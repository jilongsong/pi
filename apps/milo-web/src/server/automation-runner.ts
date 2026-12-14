// One automation run: create a session, give it the task, wait for it to settle,
// then record the outcome. Every run gets a fresh session, so its transcript and
// its cost belong to that run alone.
//
// The runner is also the only place that knows how many runs are in flight. It
// counts from the moment a run is dispatched — before its session exists — so
// the scheduler's slot budget matches what is actually happening, and it keys
// runs by run id so `overlap: replace` can hold two at once without one deleting
// the other's bookkeeping.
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
import { stateLine } from "./automation-store.ts";
import type { HostedSession, SessionHost } from "./session-host.ts";
import { formatInstant } from "./schedule.ts";
import type { AutomationRunContext } from "./tools/automation.ts";

/**
 * Tools each access tier may call without asking. Read-only tools are always
 * allowed; MCP tools are a separate switch because a server can write, so the
 * read-only tier refuses them like any other mutating tool.
 */
const ACCESS_TIERS: Record<AutomationAccess, { tools: readonly string[]; allowMcp: boolean }> = {
	readOnly: { tools: [], allowMcp: false },
	workspace: { tools: ["write", "edit", "bash", "patch"], allowMcp: true },
	fullAccess: { tools: [], allowMcp: true },
};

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

/** How a run stopped waiting. `settled` is the only one that carries a report. */
type SettleOutcome = { kind: "settled" } | { kind: "timeout" } | { kind: "stopped" };

/** One run in flight, counted from dispatch so the slot budget is not optimistic. */
type ActiveRun = {
	readonly automationId: string;
	/** Set by `stop()`; the run then ends as `aborted` instead of failed. */
	stopped: boolean;
	hosted: HostedSession | null;
};

export class AutomationRunner {
	readonly #host: SessionHost;
	readonly #store: AutomationStore;
	readonly #now: () => number;
	/** Keyed by run id: `overlap: replace` can hold two runs for one automation. */
	readonly #runs = new Map<string, ActiveRun>();

	constructor(host: SessionHost, store: AutomationStore, now: () => number = Date.now) {
		this.#host = host;
		this.#store = store;
		this.#now = now;
	}

	/** True while this automation has a run in flight. */
	running(automationId: string): boolean {
		for (const run of this.#runs.values()) {
			if (run.automationId === automationId) return true;
		}
		return false;
	}

	/** Runs in flight across every automation, for the scheduler's slot budget. */
	activeCount(): number {
		return this.#runs.size;
	}

	/** Stop every run of this automation. Each one records itself as aborted. */
	stop(automationId: string): void {
		for (const run of this.#runs.values()) {
			if (run.automationId !== automationId) continue;
			run.stopped = true;
			void run.hosted?.abort();
		}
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
		const runId = randomUUID();
		let run: AutomationRun = {
			id: runId,
			automationId: automation.id,
			scheduledAt,
			trigger,
			status: "running",
			startedAt: this.#now(),
		};
		this.#store.appendRun(run);

		const active: ActiveRun = { automationId: automation.id, stopped: false, hosted: null };
		this.#runs.set(runId, active);

		let report: AutomationReport | undefined;
		const history = this.#store.readRuns(automation.id, 200);
		const context: AutomationRunContext = {
			name: automation.name,
			scheduledAt,
			timeZone: scheduleTimeZone(automation),
			runNumber: history.length + 1,
			recent: this.#store.readState(automation.id, 3),
			allowedTools: [...ACCESS_TIERS[automation.access].tools, ...automation.extraTools],
			fullAccess: automation.access === "fullAccess",
			allowMcp: ACCESS_TIERS[automation.access].allowMcp,
			onReport: (value) => {
				report = value;
			},
		};

		try {
			let hosted: HostedSession;
			try {
				hosted = await this.#host.createBackground(automation.cwd, context);
			} catch (error) {
				return this.#finish(run, "failed", `无法创建工作区会话：${errorMessage(error)}`, onRun);
			}
			active.hosted = hosted;

			hosted.session.setSessionName(`自动化 · ${automation.name}`);
			run = { ...run, sessionId: hosted.id };
			this.#store.appendRun(run);
			if (active.stopped) return this.#finish(run, "aborted", "这次运行在开始前被停止。", onRun);

			const outcome = await this.#promptAndSettle(active, hosted, automation, scheduledAt);
			const snapshot = hosted.snapshot();
			const usage = snapshot.usage;
			const finalReport = report ?? fallbackReport(snapshot);
			const status =
				outcome.kind === "timeout"
					? "failed"
					: outcome.kind === "stopped"
						? "aborted"
						: finalReport.status === "attention"
							? "attention"
							: finalReport.status === "failed"
								? "failed"
								: "ok";
			const detail =
				outcome.kind === "timeout"
					? `超过 ${automation.maxRunMinutes} 分钟仍未结束，已停止。`
					: outcome.kind === "stopped"
						? "这次运行被停止。"
						: finalReport.status === "failed"
							? finalReport.summary
							: undefined;
			run = {
				...run,
				status,
				// Only a run that ended by itself has a conclusion. A timeout or a
				// stop reports why it ended, not what the model had said so far.
				...(outcome.kind === "settled"
					? { report: finalReport, reportSource: report ? "tool" : "fallback" as const }
					: {}),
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
			this.#runs.delete(runId);
		}
	}

	async #promptAndSettle(
		active: ActiveRun,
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
			// messages are finished, so no further turn can follow this one.
			if (event.kind !== "status" || event.isStreaming) return;
			settle(active.stopped ? { kind: "stopped" } : { kind: "settled" });
		});
		const timer = setTimeout(() => {
			settle({ kind: "timeout" });
			void hosted.abort();
		}, automation.maxRunMinutes * 60_000);
		try {
			await hosted.prompt(renderPrompt(automation, scheduledAt));
			return await settled;
		} catch (error) {
			// A stop aborts the turn, which can surface here as a rejected prompt.
			// That is the user's decision, not a failure, so it is not rethrown.
			if (active.stopped) return { kind: "stopped" };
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
