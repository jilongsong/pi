// The automation scheduler: one timer for every automation, one queue for the
// runs waiting on a slot, and the policy that decides whether a due automation
// actually runs. Nothing here creates sessions; that is the runner's job.
//
// Concurrency is counted by the runner alone (`activeCount`), because the runner
// is what knows a run exists before its session does. A second counter here
// would count the same run twice and quietly halve the slot budget.
import type { Automation, AutomationRun, SchedulerStatus } from "../contract/automations.ts";
import type { AutomationRunner } from "./automation-runner.ts";
import type { AutomationStore } from "./automation-store.ts";
import { nextRunFor, startOfDay, wallClock } from "./schedule.ts";
import type { SessionHost } from "./session-host.ts";

const MAX_TIMER_MS = 24 * 60 * 60 * 1000;
/** Background runs take a runtime slot each; the page needs the rest of the pool. */
const MAX_CONCURRENT_RUNS = 2;
const MAX_QUEUE = 20;
/** Cap the scan back through a long outage instead of enumerating thousands of misses. */
const MAX_MISSED_SCAN = 500;
/** Three failures in a row pause an automation, so a broken prompt cannot burn budget. */
const FAILURE_LIMIT = 3;

type QueuedRun = { automationId: string; scheduledAt: number };

/** What one due occurrence turned into. `queued` keeps an existing queue entry. */
type Dispatch = "started" | "queued" | "skipped";

export type SchedulerDeps = {
	host: SessionHost;
	store: AutomationStore;
	runner: AutomationRunner;
	now?: () => number;
	/** Called when something the page shows changed; the server turns it into SSE. */
	onChange?: () => void;
};

export class AutomationScheduler {
	readonly #deps: SchedulerDeps;
	readonly #now: () => number;
	#timer: ReturnType<typeof setTimeout> | null = null;
	#fireAt: number | null = null;
	#queue: QueuedRun[] = [];
	#stopped = false;
	/**
	 * When this process started. It separates "the app was not running" from
	 * "the timer fired late": both look like an overdue occurrence, only the
	 * first one is a miss the user should be told about.
	 */
	readonly #startedAt: number;

	constructor(deps: SchedulerDeps) {
		this.#deps = deps;
		this.#now = deps.now ?? Date.now;
		this.#startedAt = this.#now();
	}

	start(): void {
		// Runs a previous process left marked running cannot be resumed.
		this.#deps.store.closeInterruptedRuns(this.#now());
		this.tick();
	}

	status(): SchedulerStatus {
		return {
			nextFireAt: this.#fireAt,
			running: this.#deps.runner.activeCount(),
			queued: this.#queue.length,
		};
	}

	/** Idempotent: called by the timer, on server start, and when a page connects. */
	tick(): void {
		if (this.#stopped) return;
		const now = this.#now();
		this.#drainQueue(now);
		let changed = false;
		for (const automation of this.#deps.store.list()) {
			if (this.#handleDue(automation, now)) changed = true;
		}
		if (changed) {
			this.#deps.store.persist();
			this.#deps.onChange?.();
		}
		this.#arm();
	}

	/** Recompute the timer after definitions changed. */
	reload(): void {
		this.#arm();
	}

	stop(): void {
		this.#stopped = true;
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = null;
		this.#fireAt = null;
	}

	#capacity(): number {
		return MAX_CONCURRENT_RUNS - this.#deps.runner.activeCount();
	}

	#find(id: string): Automation | undefined {
		return this.#deps.store.list().find((entry) => entry.id === id);
	}

	/** Start the oldest wait that can start now; anything ahead of it still blocks the line. */
	#drainQueue(now: number): void {
		while (this.#queue.length > 0) {
			const next = this.#queue[0];
			if (!next) return;
			const automation = this.#find(next.automationId);
			if (!automation || !this.#eligible(automation)) {
				this.#queue.shift();
				continue;
			}
			const dispatch = this.#dispatch(automation, next.scheduledAt, now, true);
			// Still no slot (or the earlier run is still going): keep it at the head.
			if (dispatch === "queued") return;
			this.#queue.shift();
		}
	}

	/** In this workspace, switched on, and not paused. Overlap is decided later. */
	#eligible(automation: Automation): boolean {
		if (automation.cwd !== this.#deps.host.cwd) return false;
		return automation.enabled && !automation.pausedReason;
	}

	/** Advance the plan and dispatch at most one occurrence per automation per tick. */
	#handleDue(automation: Automation, now: number): boolean {
		if (!this.#eligible(automation)) return false;
		const due = automation.nextRunAt;
		if (due === null || due > now) return false;

		// Walk forward to the last occurrence at or before now. One dispatch covers
		// the whole gap; the earlier ones are reported as missed, not replayed.
		let latest = due;
		let missed = 0;
		for (let step = 0; step < MAX_MISSED_SCAN; step += 1) {
			const next = nextRunFor(automation.schedule, latest);
			if (next === null || next > now) break;
			missed += 1;
			latest = next;
		}
		automation.nextRunAt = nextRunFor(automation.schedule, latest);
		if (automation.nextRunAt === null) automation.enabled = false;
		if (missed > 0) {
			this.#recordSkipped(automation, due, "missed", `应用没运行期间错过了 ${missed} 次触发，只补跑最近一次。`);
		}
		this.#dispatch(automation, latest, now, false);
		return true;
	}

	/**
	 * Apply the policy to one due occurrence. `queued` means the occurrence is
	 * arriving from the wait list, so failing to start keeps it there instead of
	 * pushing a second entry for the same automation.
	 */
	#dispatch(automation: Automation, scheduledAt: number, now: number, queued: boolean): Dispatch {
		if (now - scheduledAt > automation.misfireGraceSeconds * 1000) {
			this.#recordSkipped(
				automation,
				scheduledAt,
				"missed",
				`错过超过 ${Math.round(automation.misfireGraceSeconds / 60)} 分钟，不补跑。`,
			);
			return "skipped";
		}
		// `catchUp: none` refuses occurrences from before this process started. A
		// late timer for an occurrence this process was already alive for still
		// runs: that lateness is the event loop's, not a missed window.
		if (automation.catchUp === "none" && scheduledAt < this.#startedAt) {
			this.#recordSkipped(automation, scheduledAt, "missed", "这次触发在应用未运行期间错过，按设置不补跑。");
			return "skipped";
		}
		if (this.#inQuietHours(automation, scheduledAt)) {
			this.#recordSkipped(automation, scheduledAt, "quiet-hours", "这次触发落在静默时段内。");
			return "skipped";
		}
		const limit = this.#quotaExceeded(automation, now);
		if (limit === "daily-limit") {
			this.#recordSkipped(automation, scheduledAt, limit, "已达到今日运行次数上限。");
			return "skipped";
		}
		if (limit === "cost-limit") {
			this.#recordSkipped(automation, scheduledAt, limit, "已达到今日成本上限。");
			return "skipped";
		}
		if (this.#deps.runner.running(automation.id)) {
			if (automation.overlap === "skip") {
				this.#recordSkipped(automation, scheduledAt, "overlap", "上一次运行还没结束。");
				return "skipped";
			}
			if (automation.overlap === "replace") {
				// The old run records itself as aborted; a newer run already owns
				// this automation in the runner, so starting now is safe.
				this.#deps.runner.stop(automation.id);
			} else {
				return this.#enqueue(automation, scheduledAt, queued);
			}
		}
		if (this.#capacity() <= 0) return this.#enqueue(automation, scheduledAt, queued);
		this.#start(automation, scheduledAt);
		return "started";
	}

	#enqueue(automation: Automation, scheduledAt: number, queued: boolean): Dispatch {
		if (queued) return "queued";
		if (this.#queue.length >= MAX_QUEUE) {
			this.#recordSkipped(automation, scheduledAt, "queue-full", "等待队列已满。");
			return "skipped";
		}
		// One wait per automation: a newer occurrence makes the older one pointless.
		const index = this.#queue.findIndex((entry) => entry.automationId === automation.id);
		const entry: QueuedRun = { automationId: automation.id, scheduledAt };
		if (index >= 0) this.#queue[index] = entry;
		else this.#queue.push(entry);
		this.#deps.onChange?.();
		return "queued";
	}

	#start(automation: Automation, scheduledAt: number): void {
		void this.#deps.runner.run(automation, "schedule", scheduledAt, (run) => {
			this.#recordCompletion(automation, run);
		});
	}

	#recordCompletion(automation: Automation, run: AutomationRun): void {
		// A replaced run finishes after its successor started. The successor owns
		// the row, and the stop was the user's decision rather than a failure.
		const previous = automation.lastRun;
		const superseded =
			previous !== undefined &&
			previous.id !== run.id &&
			previous.status !== "skipped" &&
			previous.startedAt >= run.startedAt;
		if (superseded) {
			this.#deps.onChange?.();
			setImmediate(() => this.tick());
			return;
		}
		automation.lastRun = run;
		if (run.status === "failed") {
			automation.consecutiveFailures += 1;
			if (automation.consecutiveFailures >= FAILURE_LIMIT) {
				automation.pausedReason = "failures";
				automation.enabled = false;
			}
		} else if (run.status !== "aborted") {
			// A stop is neither a success nor a failure; it leaves the streak alone.
			automation.consecutiveFailures = 0;
		}
		this.#deps.store.persist();
		this.#deps.onChange?.();
		// The slot is free and the queue may be waiting.
		setImmediate(() => this.tick());
	}

	#recordSkipped(
		automation: Automation,
		scheduledAt: number,
		reason: AutomationRun["reason"],
		detail: string,
	): void {
		const run: AutomationRun = {
			id: `skip-${automation.id}-${scheduledAt}`,
			automationId: automation.id,
			scheduledAt,
			trigger: "schedule",
			status: "skipped",
			...(reason ? { reason } : {}),
			detail,
			startedAt: this.#now(),
		};
		this.#deps.store.appendRun(run);
		automation.lastRun = run;
	}

	#inQuietHours(automation: Automation, instant: number): boolean {
		const quiet = automation.quietHours;
		if (!quiet) return false;
		const { hour, minute } = wallClock(instant, scheduleTimeZone(automation));
		const current = hour * 60 + minute;
		const [startHour, startMinute] = quiet.start.split(":").map(Number);
		const [endHour, endMinute] = quiet.end.split(":").map(Number);
		if (startHour === undefined || startMinute === undefined || endHour === undefined || endMinute === undefined) {
			return false;
		}
		const start = startHour * 60 + startMinute;
		const end = endHour * 60 + endMinute;
		return start <= end ? current >= start && current < end : current >= start || current < end;
	}

	#quotaExceeded(automation: Automation, now: number): "daily-limit" | "cost-limit" | null {
		const runs = this.#deps.store
			.runsSince(automation.id, startOfDay(now, scheduleTimeZone(automation)))
			.filter((run) => run.status !== "skipped");
		if (automation.dailyRunLimit > 0 && runs.length >= automation.dailyRunLimit) return "daily-limit";
		const cost = runs.reduce((total, run) => total + (run.cost ?? 0), 0);
		if (automation.dailyCostLimitUsd > 0 && cost >= automation.dailyCostLimitUsd) return "cost-limit";
		return null;
	}

	/** Point the single timer at the earliest pending plan. */
	#arm(): void {
		if (this.#stopped) return;
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = null;
		const now = this.#now();
		let earliest: number | null = null;
		for (const automation of this.#deps.store.list()) {
			if (automation.cwd !== this.#deps.host.cwd) continue;
			if (!automation.enabled || automation.pausedReason) continue;
			if (automation.nextRunAt === null) continue;
			if (earliest === null || automation.nextRunAt < earliest) earliest = automation.nextRunAt;
		}
		this.#fireAt = earliest;
		if (earliest === null) return;
		// setTimeout overflows past its 32-bit ceiling and fires immediately.
		const delay = Math.min(Math.max(earliest - now, 0), MAX_TIMER_MS);
		this.#timer = setTimeout(() => {
			this.#timer = null;
			this.tick();
		}, delay);
		// The HTTP listener keeps the process alive; this timer must not.
		this.#timer.unref?.();
	}
}

/** The plan's zone; a single-shot run keeps the machine's zone as its reference. */
function scheduleTimeZone(automation: Automation): string {
	return automation.schedule.kind === "cron"
		? automation.schedule.timeZone
		: Intl.DateTimeFormat().resolvedOptions().timeZone;
}
