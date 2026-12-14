// One automation run: create a session, give it the task, wait for it to settle,
// then record the outcome. Every run gets a fresh session, so its transcript and
// its cost belong to that run alone.
import { randomUUID } from "node:crypto";
import type {
	Automation,
	AutomationAccess,
	AutomationReport,
	AutomationRun,
} from "../contract/automations.ts";
import type { SessionSnapshot } from "../contract/api.ts";
import type { UiBlock, UiEvent } from "../contract/events.ts";
import type { AutomationStore } from "./automation-store.ts";
import type { HostedSession, SessionHost } from "./session-host.ts";
import { formatInstant } from "./schedule.ts";
import type { AutomationRunContext } from "./tools/automation.ts";

/** Tools each access tier may call without asking. Read-only tools are always allowed. */
const ACCESS_TOOLS: Record<AutomationAccess, readonly string[]> = {
	readOnly: [],
	workspace: ["write", "edit", "bash", "patch"],
	fullAccess: [],
};

/** One line of `state.md`, which becomes the next run's memory. */
function stateLine(run: AutomationRun): string {
	const when = new Date(run.startedAt).toISOString();
	const title = run.report?.title ?? run.detail ?? "未产生结论";
	return `- ${when} ${run.status} ${title}`;
}

/** A report inferred from the final assistant message when the model skipped the tool. */
function fallbackReport(snapshot: SessionSnapshot): AutomationReport {
	const assistant = [...snapshot.messages].reverse().find((message) => message.role === "assistant");
	const text =
		assistant?.blocks
			.filter((block: UiBlock): block is Extract<UiBlock, { type: "text" }> => block.type === "text")
			.map((block) => block.text)
			.join("\n")
			.trim() ?? "";
	const plain = text.replace(/^#{1,6}\s*/gm, "").trim();
	const firstLine = plain.split("\n").find((line) => line.trim().length > 0) ?? "运行结束";
	return {
		status: "ok",
		title: firstLine.slice(0, 120),
		summary: plain.slice(0, 600) || "这次运行没有产生文本结论。",
	};
}

/** Substitute the template variables a prompt may use. */
export function renderPrompt(automation: Automation, scheduledAt: number): string {
	const last = automation.lastRun?.finishedAt ?? automation.lastRun?.startedAt;
	const values: Record<string, string> = {
		now: formatInstant(scheduledAt, scheduleTimeZone(automation)),
		lastRun: last === undefined ? "从未运行" : formatInstant(last, scheduleTimeZone(automation)),
		workspace: automation.cwd,
		automation: automation.name,
	};
	return automation.prompt.replace(/\{\{(\w+)\}\}/g, (match, key: string) => values[key] ?? match);
}

function scheduleTimeZone(automation: Automation): string {
	return automation.schedule.kind === "cron"
		? automation.schedule.timeZone
		: Intl.DateTimeFormat().resolvedOptions().timeZone;
}

type SettleOutcome = { kind: "settled" } | { kind: "timeout" } | { kind: "cancelled" };

export class AutomationRunner {
	readonly #host: SessionHost;
	readonly #store: AutomationStore;
	readonly #now: () => number;
	#active = new Map<string, HostedSession>();

	constructor(host: SessionHost, store: AutomationStore, now: () => number = Date.now) {
		this.#host = host;
		this.#store = store;
		this.#now = now;
	}

	/** True while this automation has a run in flight. */
	running(automationId: string): boolean {
		return this.#active.has(automationId);
	}

	/** Runs in flight across every automation, for the scheduler's slot budget. */
	activeCount(): number {
		return this.#active.size;
	}

	/** Stop the run in flight, if any. The run record is written by `run()`. */
	stop(automationId: string): void {
		void this.#active.get(automationId)?.abort();
	}

	/**
	 * Run the automation once and resolve with the recorded run. Callers usually
	 * fire and forget; the run reports itself through `onRun`.
	 */
	async run(
		automation: Automation,
		trigger: "schedule" | "manual",
		scheduledAt: number,
		onRun?: (run: AutomationRun) => void,
	): Promise<AutomationRun> {
		const startedAt = this.#now();
		let run: AutomationRun = {
			id: randomUUID(),
			automationId: automation.id,
			scheduledAt,
			trigger,
			status: "running",
			startedAt,
		};
		this.#store.appendRun(run);

		let report: AutomationReport | undefined;
		const history = this.#store.readRuns(automation.id, 200);
		const context: AutomationRunContext = {
			name: automation.name,
			scheduledAt,
			timeZone: scheduleTimeZone(automation),
			runNumber: history.length + 1,
			recent: this.#store.readState(automation.id, 3),
			allowedTools: [...ACCESS_TOOLS[automation.access], ...automation.extraTools],
			fullAccess: automation.access === "fullAccess",
			onReport: (value) => {
				report = value;
			},
		};

		let hosted: HostedSession;
		try {
			hosted = await this.#host.createBackground(automation.cwd, context);
		} catch (error) {
			return this.#finish(run, "failed", `无法创建工作区会话：${errorMessage(error)}`, onRun);
		}

		this.#active.set(automation.id, hosted);
		try {
			const name = `自动化 · ${automation.name}`;
			hosted.session.setSessionName(name);
			run = { ...run, sessionId: hosted.id };
			this.#store.appendRun(run);

			const outcome = await this.#promptAndSettle(hosted, automation, scheduledAt);
			const snapshot = hosted.snapshot();
			const usage = snapshot.usage;
			const finalReport = report ?? fallbackReport(snapshot);
			const reportSource = report ? "tool" : "fallback";
			const failed = outcome.kind !== "settled";
			const status =
				failed
					? outcome.kind === "timeout"
						? "failed"
						: "aborted"
					: finalReport.status === "attention"
						? "attention"
						: finalReport.status === "failed"
							? "failed"
							: "ok";
			const detail =
				outcome.kind === "timeout"
					? `超过 ${automation.maxRunMinutes} 分钟仍未结束，已停止。`
					: outcome.kind === "cancelled"
						? "本次运行被停止。"
						: finalReport.status === "failed"
							? finalReport.summary
							: undefined;
			run = {
				...run,
				status,
				report: finalReport,
				reportSource,
				finishedAt: this.#now(),
				...(usage?.cost === undefined ? {} : { cost: usage.cost }),
				...(detail ? { detail } : {}),
			};
			this.#store.appendRun(run);
			this.#store.appendState(automation.id, stateLine(run));
			onRun?.(run);
			return run;
		} catch (error) {
			return this.#finish(run, "failed", errorMessage(error), onRun);
		} finally {
			this.#active.delete(automation.id);
		}
	}

	async #promptAndSettle(
		hosted: HostedSession,
		automation: Automation,
		scheduledAt: number,
	): Promise<SettleOutcome> {
		let settle = (outcome: SettleOutcome): void => {};
		const settled = new Promise<SettleOutcome>((resolve) => {
			settle = resolve;
		});
		const unsubscribe = hosted.subscribe((event: UiEvent) => {
			// `status` false is the kernel's settled signal: retries and queued
			// messages are finished, so no further run can follow this one.
			if (event.kind === "status" && !event.isStreaming) settle({ kind: "settled" });
		});
		const timer = setTimeout(() => {
			settle({ kind: "timeout" });
			void hosted.abort();
		}, automation.maxRunMinutes * 60_000);
		try {
			await hosted.prompt(renderPrompt(automation, scheduledAt));
			const outcome = await settled;
			return outcome;
		} catch (error) {
			settle({ kind: "cancelled" });
			if (hosted.session.isStreaming) await hosted.abort().catch(() => undefined);
			throw error;
		} finally {
			clearTimeout(timer);
			unsubscribe();
		}
	}

	#finish(
		run: AutomationRun,
		status: AutomationRun["status"],
		detail: string,
		onRun?: (run: AutomationRun) => void,
	): AutomationRun {
		const finished: AutomationRun = { ...run, status, detail, finishedAt: this.#now() };
		this.#store.appendRun(finished);
		this.#store.appendState(run.automationId, stateLine(finished));
		onRun?.(finished);
		return finished;
	}
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
