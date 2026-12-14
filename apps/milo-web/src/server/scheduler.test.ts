// Scheduler policy tests: dispatch, overlap, catch-up, quiet hours, quotas, and
// the failure pause. The runner is a double, so no agent process is involved.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { Automation, AutomationRun, AutomationRunStatus } from "../contract/automations.ts";
import type { AutomationRunner } from "./automation-runner.ts";
import { AutomationStore } from "./automation-store.ts";
import { AutomationScheduler } from "./scheduler.ts";
import type { SessionHost } from "./session-host.ts";

const CWD = "/work/project";
const root = mkdtempSync(join(tmpdir(), "milo-scheduler-"));
after(() => rmSync(root, { recursive: true, force: true }));

let clockTime = Date.UTC(2025, 0, 1, 12, 0);
const now = (): number => clockTime;

function fakeHost(): SessionHost {
	// Only `cwd` is read: the scheduler never touches session state.
	return { cwd: CWD } as unknown as SessionHost;
}

type Finish = (status: AutomationRunStatus) => void;

class FakeRunner {
	runs: Array<{ automationId: string; scheduledAt: number }> = [];
	stopped: string[] = [];
	/** FIFO per automation: `overlap: replace` can hold two runs for one id. */
	#pending = new Map<string, Finish[]>();

	running(automationId: string): boolean {
		return (this.#pending.get(automationId)?.length ?? 0) > 0;
	}

	activeCount(): number {
		let active = 0;
		for (const queue of this.#pending.values()) active += queue.length;
		return active;
	}

	stop(automationId: string): void {
		this.stopped.push(automationId);
	}

	run(
		automation: Automation,
		_trigger: "schedule" | "manual",
		scheduledAt: number,
		onRun?: (run: AutomationRun) => void,
	): Promise<AutomationRun> {
		this.runs.push({ automationId: automation.id, scheduledAt });
		return new Promise((resolve) => {
			const finish = (status: AutomationRunStatus): void => {
				const run: AutomationRun = {
					id: `run-${automation.id}-${scheduledAt}`,
					automationId: automation.id,
					scheduledAt,
					trigger: "schedule",
					status,
					startedAt: now(),
					finishedAt: now(),
				};
				onRun?.(run);
				resolve(run);
			};
			const queue = this.#pending.get(automation.id) ?? [];
			queue.push(finish);
			this.#pending.set(automation.id, queue);
		});
	}

	/** Finish the oldest run of this automation, the way a real run settles. */
	finish(automationId: string, status: AutomationRunStatus): void {
		const queue = this.#pending.get(automationId);
		const next = queue?.shift();
		if (queue && queue.length === 0) this.#pending.delete(automationId);
		next?.(status);
	}

	asRunner(): AutomationRunner {
		return this as unknown as AutomationRunner;
	}
}

function automation(overrides: Partial<Automation> = {}): Automation {
	return {
		id: "a1",
		name: "每日站会",
		cwd: CWD,
		enabled: true,
		schedule: { kind: "cron", expr: "0 9 * * *", timeZone: "UTC" },
		prompt: "汇总昨天的提交",
		access: "readOnly",
		extraTools: [],
		maxRunMinutes: 10,
		dailyRunLimit: 0,
		dailyCostLimitUsd: 0,
		overlap: "skip",
		catchUp: "once",
		misfireGraceSeconds: 600,
		nextRunAt: clockTime,
		consecutiveFailures: 0,
		createdAt: clockTime,
		updatedAt: clockTime,
		...overrides,
	};
}

function setup(automations: Automation[]) {
	const store = new AutomationStore(join(root, `${Math.random().toString(36).slice(2)}`));
	store.list().push(...automations);
	store.persist();
	const runner = new FakeRunner();
	const scheduler = new AutomationScheduler({ host: fakeHost(), store, runner: runner.asRunner(), now });
	return { store, runner, scheduler };
}

/** Bring the plan back to "due now" so one test can exercise several runs. */
function setDue(store: AutomationStore, id: string): void {
	const entry = store.list().find((item) => item.id === id);
	if (entry) entry.nextRunAt = clockTime;
}

function lastRun(store: AutomationStore, id: string): AutomationRun | undefined {
	return store.readRuns(id, 1)[0];
}

describe("dispatch", () => {
	it("starts a due automation and advances its plan", () => {
		const { store, runner, scheduler } = setup([automation()]);
		scheduler.tick();
		assert.equal(runner.runs.length, 1);
		assert.equal(runner.runs[0]?.scheduledAt, clockTime);
		assert.equal(store.list()[0]?.nextRunAt, Date.UTC(2025, 0, 2, 9, 0));
	});

	it("does nothing while the plan is in the future", () => {
		const { runner, scheduler } = setup([automation({ nextRunAt: clockTime + 60_000 })]);
		scheduler.tick();
		assert.equal(runner.runs.length, 0);
	});

	it("ignores another workspace's automation", () => {
		const { runner, scheduler } = setup([automation({ cwd: "/work/other" })]);
		scheduler.tick();
		assert.equal(runner.runs.length, 0);
	});

	it("ignores disabled and paused automations", () => {
		const { runner, scheduler } = setup([
			automation({ id: "off", enabled: false }),
			automation({ id: "paused", pausedReason: "failures" }),
		]);
		scheduler.tick();
		assert.equal(runner.runs.length, 0);
	});
});

describe("catch-up", () => {
	it("skips an occurrence beyond the misfire grace", () => {
		const { store, runner, scheduler } = setup([automation({ nextRunAt: clockTime - 3600_000 })]);
		scheduler.tick();
		assert.equal(runner.runs.length, 0);
		assert.equal(lastRun(store, "a1")?.reason, "missed");
	});

	it("runs an occurrence inside the grace window", () => {
		const { runner, scheduler } = setup([automation({ nextRunAt: clockTime - 120_000 })]);
		scheduler.tick();
		assert.equal(runner.runs.length, 1);
	});

	it("collapses a long outage into one run plus one missed record", () => {
		// Hourly plan, app closed for a day: 24 occurrences, one dispatch.
		const { store, runner, scheduler } = setup([
			automation({ schedule: { kind: "cron", expr: "0 * * * *", timeZone: "UTC" }, nextRunAt: clockTime - 24 * 3600_000 }),
		]);
		scheduler.tick();
		assert.equal(runner.runs.length, 1);
		const skipped = store.readRuns("a1", 10).filter((run) => run.status === "skipped");
		assert.equal(skipped.length, 1);
		assert.match(skipped[0]?.detail ?? "", /错过/);
	});
});

describe("overlap", () => {
	it("skips a second run while the first is in flight", () => {
		const { store, runner, scheduler } = setup([automation()]);
		scheduler.tick();
		runner.runs.length = 0;
		const first = store.list()[0];
		if (first) first.nextRunAt = clockTime;
		scheduler.tick();
		assert.equal(runner.runs.length, 0);
		assert.equal(lastRun(store, "a1")?.reason, "overlap");
	});

	it("queues instead of skipping when configured", () => {
		const { store, runner, scheduler } = setup([automation({ overlap: "queue" })]);
		scheduler.tick();
		runner.runs.length = 0;
		const first = store.list()[0];
		if (first) first.nextRunAt = clockTime;
		scheduler.tick();
		assert.equal(scheduler.status().queued, 1);
		assert.equal(runner.runs.length, 0);
	});

	it("stops the running run when replacing", () => {
		const { store, runner, scheduler } = setup([automation({ overlap: "replace" })]);
		scheduler.tick();
		runner.runs.length = 0;
		const first = store.list()[0];
		if (first) first.nextRunAt = clockTime;
		scheduler.tick();
		assert.deepEqual(runner.stopped, ["a1"]);
	});
});

describe("quiet hours", () => {
	it("skips a trigger inside the window", () => {
		const { store, runner, scheduler } = setup([
			automation({ quietHours: { start: "11:00", end: "13:00" } }),
		]);
		scheduler.tick();
		assert.equal(runner.runs.length, 0);
		assert.equal(lastRun(store, "a1")?.reason, "quiet-hours");
	});

	it("runs outside the window, including one that wraps midnight", () => {
		const { runner, scheduler } = setup([
			automation({ quietHours: { start: "22:00", end: "08:00" } }),
		]);
		scheduler.tick();
		assert.equal(runner.runs.length, 1);
	});
});

describe("quotas", () => {
	it("stops at the daily run limit", () => {
		const { store, runner, scheduler } = setup([automation({ dailyRunLimit: 1 })]);
		store.appendRun({
			id: "earlier",
			automationId: "a1",
			scheduledAt: clockTime - 3600_000,
			trigger: "schedule",
			status: "ok",
			startedAt: clockTime - 3600_000,
			finishedAt: clockTime - 3000_000,
			cost: 0.01,
		});
		scheduler.tick();
		assert.equal(runner.runs.length, 0);
		assert.equal(lastRun(store, "a1")?.reason, "daily-limit");
	});

	it("stops at the daily cost limit", () => {
		const { store, runner, scheduler } = setup([automation({ dailyCostLimitUsd: 0.5 })]);
		store.appendRun({
			id: "expensive",
			automationId: "a1",
			scheduledAt: clockTime - 3600_000,
			trigger: "schedule",
			status: "ok",
			startedAt: clockTime - 3600_000,
			cost: 0.6,
		});
		scheduler.tick();
		assert.equal(runner.runs.length, 0);
		assert.equal(lastRun(store, "a1")?.reason, "cost-limit");
	});
});

describe("failure pause", () => {
	it("pauses after three failures in a row and records the last run", async () => {
		const { store, runner, scheduler } = setup([automation({ dailyRunLimit: 0 })]);
		for (let attempt = 0; attempt < 3; attempt += 1) {
			setDue(store, "a1");
			scheduler.tick();
			runner.finish("a1", "failed");
			await new Promise((resolve) => setImmediate(resolve));
		}
		const entry = store.list()[0];
		assert.equal(entry?.pausedReason, "failures");
		assert.equal(entry?.enabled, false);
		assert.equal(entry?.consecutiveFailures, 3);
	});

	it("resets the counter after a success", async () => {
		const { store, runner, scheduler } = setup([automation()]);
		scheduler.tick();
		runner.finish("a1", "failed");
		await new Promise((resolve) => setImmediate(resolve));
		setDue(store, "a1");
		scheduler.tick();
		runner.finish("a1", "ok");
		await new Promise((resolve) => setImmediate(resolve));
		assert.equal(store.list()[0]?.consecutiveFailures, 0);
	});
});

describe("concurrency", () => {
	it("runs two background runs at once and queues the third", () => {
		const { runner, scheduler } = setup([automation({ id: "a1" }), automation({ id: "a2" }), automation({ id: "a3" })]);
		scheduler.tick();
		assert.deepEqual(
			runner.runs.map((entry) => entry.automationId),
			["a1", "a2"],
		);
		assert.equal(scheduler.status().running, 2);
		assert.equal(scheduler.status().queued, 1);
	});

	it("starts a queued run as soon as a slot frees", async () => {
		const { runner, scheduler } = setup([automation({ id: "a1" }), automation({ id: "a2" }), automation({ id: "a3" })]);
		scheduler.tick();
		runner.finish("a1", "ok");
		await new Promise((resolve) => setImmediate(resolve));
		assert.deepEqual(
			runner.runs.map((entry) => entry.automationId),
			["a1", "a2", "a3"],
		);
		assert.equal(scheduler.status().queued, 0);
	});

	it("replaces an older wait instead of queueing twice", () => {
		const { store, scheduler } = setup([automation({ id: "a1" }), automation({ id: "a2" }), automation({ id: "a3" })]);
		scheduler.tick();
		setDue(store, "a3");
		scheduler.tick();
		assert.equal(scheduler.status().queued, 1);
		setDue(store, "a3");
		scheduler.tick();
		assert.equal(scheduler.status().queued, 1);
	});
});

describe("late timers", () => {
	it("runs an occurrence the process was alive for, even with catch-up off", () => {
		const before = clockTime;
		try {
			const { runner, scheduler } = setup([automation({ catchUp: "none" })]);
			// The timer fired three seconds late; the run is not a missed window.
			clockTime += 3000;
			scheduler.tick();
			assert.equal(runner.runs.length, 1);
		} finally {
			clockTime = before;
		}
	});

	it("skips an occurrence from before the process started when catch-up is off", () => {
		const { store, runner, scheduler } = setup([automation({ catchUp: "none", nextRunAt: clockTime - 5000 })]);
		scheduler.tick();
		assert.equal(runner.runs.length, 0);
		assert.equal(lastRun(store, "a1")?.reason, "missed");
	});
});

describe("replacement", () => {
	it("keeps the newer run when a replaced run finishes late", async () => {
		const { store, runner, scheduler } = setup([automation({ overlap: "replace" })]);
		scheduler.tick();
		setDue(store, "a1");
		scheduler.tick();
		assert.equal(runner.activeCount(), 2);
		runner.finish("a1", "aborted");
		await new Promise((resolve) => setImmediate(resolve));
		runner.finish("a1", "ok");
		await new Promise((resolve) => setImmediate(resolve));
		assert.equal(store.list()[0]?.lastRun?.status, "ok");
		assert.equal(store.list()[0]?.consecutiveFailures, 0);
	});

	it("does not pause after three user stops", async () => {
		const { store, runner, scheduler } = setup([automation()]);
		for (let attempt = 0; attempt < 3; attempt += 1) {
			setDue(store, "a1");
			scheduler.tick();
			runner.finish("a1", "aborted");
			await new Promise((resolve) => setImmediate(resolve));
		}
		assert.equal(store.list()[0]?.pausedReason, undefined);
		assert.equal(store.list()[0]?.enabled, true);
	});
});
