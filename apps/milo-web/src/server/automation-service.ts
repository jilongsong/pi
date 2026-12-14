// Definition CRUD, schedule validation, and the preview the picker renders.
// The scheduler owns timing; this file owns what an automation *is*.
import { randomUUID } from "node:crypto";
import type {
	Automation,
	AutomationInput,
	AutomationPatch,
	AutomationRun,
	Schedule,
	SchedulePreviewResponse,
} from "../contract/automations.ts";
import type { AutomationRunner } from "./automation-runner.ts";
import type { AutomationStore } from "./automation-store.ts";
import type { AutomationScheduler } from "./scheduler.ts";
import { describeSchedule, nextRunFor, nextRuns, scheduleError } from "./schedule.ts";
import type { SessionHost } from "./session-host.ts";

const PREVIEW_COUNT = 5;

export type AutomationServiceDeps = {
	host: SessionHost;
	store: AutomationStore;
	runner: AutomationRunner;
	scheduler: AutomationScheduler;
	now?: () => number;
	/** Called when the page needs to refresh: definitions or a run changed. */
	onChange?: () => void;
};

export class AutomationService {
	readonly #deps: AutomationServiceDeps;
	readonly #now: () => number;

	constructor(deps: AutomationServiceDeps) {
		this.#deps = deps;
		this.#now = deps.now ?? Date.now;
	}

	/** Definitions for this workspace only: sessions are listed the same way. */
	list(): Automation[] {
		return this.#deps.store
			.list()
			.filter((automation) => automation.cwd === this.#deps.host.cwd)
			.sort(
				(left, right) =>
					this.#rank(left) - this.#rank(right) ||
					(left.nextRunAt ?? Number.MAX_SAFE_INTEGER) - (right.nextRunAt ?? Number.MAX_SAFE_INTEGER),
			);
	}

	find(id: string): Automation | undefined {
		return this.#deps.store.list().find((automation) => automation.id === id);
	}

	/** Definition plus its run history, for the detail pane. */
	runs(id: string, limit: number, before?: number): AutomationRun[] {
		return this.#deps.store.readRuns(id, limit, before);
	}

	create(input: AutomationInput): Automation {
		const now = this.#now();
		const error = scheduleError(input.schedule, now);
		if (error) throw new Error(error);
		const nextRunAt = nextRunFor(input.schedule, now);
		if (nextRunAt === null) throw new Error("这个计划没有下一次运行时间。");
		const automation: Automation = {
			id: randomUUID(),
			name: input.name,
			cwd: this.#deps.host.cwd,
			enabled: true,
			schedule: input.schedule,
			prompt: input.prompt,
			access: input.access,
			extraTools: [...input.extraTools],
			maxRunMinutes: input.maxRunMinutes,
			dailyRunLimit: input.dailyRunLimit,
			dailyCostLimitUsd: input.dailyCostLimitUsd,
			overlap: input.overlap,
			catchUp: input.catchUp,
			misfireGraceSeconds: input.misfireGraceSeconds,
			...(input.quietHours ? { quietHours: input.quietHours } : {}),
			nextRunAt,
			consecutiveFailures: 0,
			createdAt: now,
			updatedAt: now,
		};
		this.#deps.store.list().push(automation);
		this.#commit();
		return automation;
	}

	update(id: string, patch: AutomationPatch): Automation {
		const automation = this.find(id);
		if (!automation) throw new Error(`找不到自动化 ${id}`);
		const now = this.#now();
		if (patch.schedule) {
			const error = scheduleError(patch.schedule, now);
			if (error) throw new Error(error);
			automation.schedule = patch.schedule;
			automation.nextRunAt = nextRunFor(patch.schedule, now);
		}
		if (patch.name !== undefined) automation.name = patch.name;
		if (patch.prompt !== undefined) automation.prompt = patch.prompt;
		if (patch.access !== undefined) automation.access = patch.access;
		if (patch.extraTools !== undefined) automation.extraTools = [...patch.extraTools];
		if (patch.maxRunMinutes !== undefined) automation.maxRunMinutes = patch.maxRunMinutes;
		if (patch.dailyRunLimit !== undefined) automation.dailyRunLimit = patch.dailyRunLimit;
		if (patch.dailyCostLimitUsd !== undefined) automation.dailyCostLimitUsd = patch.dailyCostLimitUsd;
		if (patch.overlap !== undefined) automation.overlap = patch.overlap;
		if (patch.catchUp !== undefined) automation.catchUp = patch.catchUp;
		if (patch.misfireGraceSeconds !== undefined) automation.misfireGraceSeconds = patch.misfireGraceSeconds;
		// `null` clears the window; an absent field leaves it alone.
		if (patch.quietHours !== undefined) automation.quietHours = patch.quietHours ?? undefined;
		if (patch.enabled !== undefined) {
			automation.enabled = patch.enabled;
			if (patch.enabled) {
				// Re-enabling resumes the plan from now; the old occurrence may be long past.
				automation.pausedReason = undefined;
				automation.consecutiveFailures = 0;
				const next = nextRunFor(automation.schedule, now);
				automation.nextRunAt = next;
				automation.enabled = next !== null;
			}
		}
		automation.updatedAt = now;
		this.#commit();
		return automation;
	}

	remove(id: string): void {
		const list = this.#deps.store.list();
		const index = list.findIndex((automation) => automation.id === id);
		if (index < 0) throw new Error(`找不到自动化 ${id}`);
		// A deleted automation must not keep spending: stop what it is running,
		// then drop the definition. The run record still lands in its history.
		this.#deps.runner.stop(id);
		list.splice(index, 1);
		this.#deps.store.persist();
		// Run history stays on disk: the sessions it points at are still there.
		this.#deps.scheduler.reload();
		this.#deps.onChange?.();
	}

	/** Start one run now. Quotas and quiet hours are skipped: the user asked. */
	async runNow(id: string): Promise<void> {
		const automation = this.find(id);
		if (!automation) throw new Error(`找不到自动化 ${id}`);
		if (automation.cwd !== this.#deps.host.cwd) throw new Error("这个自动化属于另一个工作区。");
		if (this.#deps.runner.running(id)) throw new Error("这个自动化正在运行，先等它结束。");
		void this.#deps.runner.run(automation, "manual", this.#now(), (run) => {
			this.#completion(automation, run);
		});
		this.#deps.onChange?.();
	}

	/** Validation plus the next five instants; the page never parses a cron itself. */
	preview(schedule: Schedule): SchedulePreviewResponse {
		const now = this.#now();
		const error = scheduleError(schedule, now);
		const describe = describeSchedule(schedule);
		if (error) return { describe, error };
		return { describe, next: nextRuns(schedule, now, PREVIEW_COUNT) };
	}

	/** A finished manual run still counts toward failures and history. */
	#completion(automation: Automation, run: AutomationRun): void {
		automation.lastRun = run;
		automation.consecutiveFailures =
			run.status === "failed" || run.status === "aborted" ? automation.consecutiveFailures + 1 : 0;
		this.#deps.store.persist();
		this.#deps.onChange?.();
	}

	#commit(): void {
		this.#deps.store.persist();
		this.#deps.scheduler.reload();
		this.#deps.onChange?.();
	}

	/** Needs attention first, then soonest planned, then paused ones last. */
	#rank(automation: Automation): number {
		if (automation.pausedReason) return 3;
		if (!automation.enabled) return 4;
		if (automation.lastRun?.status === "attention" || automation.lastRun?.status === "failed") return 0;
		return 1;
	}
}
