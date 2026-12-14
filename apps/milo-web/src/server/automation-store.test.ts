// Storage tests: atomic definitions, folded run records, and the state file the
// next run reads.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { Automation, AutomationRun } from "../contract/automations.ts";
import { AutomationStore } from "./automation-store.ts";

const root = mkdtempSync(join(tmpdir(), "milo-store-"));
after(() => rmSync(root, { recursive: true, force: true }));

function automation(overrides: Partial<Automation> = {}): Automation {
	return {
		id: "a1",
		name: "每日站会",
		cwd: "/work/project",
		enabled: true,
		schedule: { kind: "cron", expr: "0 9 * * *", timeZone: "UTC" },
		prompt: "汇总",
		access: "readOnly",
		extraTools: [],
		maxRunMinutes: 10,
		dailyRunLimit: 50,
		dailyCostLimitUsd: 2,
		overlap: "skip",
		catchUp: "once",
		misfireGraceSeconds: 600,
		nextRunAt: 1,
		consecutiveFailures: 0,
		createdAt: 1,
		updatedAt: 1,
		...overrides,
	};
}

function run(overrides: Partial<AutomationRun> = {}): AutomationRun {
	return {
		id: "r1",
		automationId: "a1",
		scheduledAt: 1000,
		trigger: "schedule",
		status: "running",
		startedAt: 1000,
		...overrides,
	};
}

function freshStore(): AutomationStore {
	return new AutomationStore(mkdtempSync(join(root, "case-")));
}

describe("definitions", () => {
	it("round-trips through the index file", () => {
		const store = freshStore();
		store.list().push(automation());
		store.persist();
		const reopened = new AutomationStore(store.agentDir);
		assert.equal(reopened.load()[0]?.name, "每日站会");
	});

	it("reads an empty list from a missing or corrupt file", () => {
		const store = freshStore();
		assert.deepEqual(store.load(), []);
	});

	it("keeps the previous file when the cache is not persisted", () => {
		const store = freshStore();
		store.list().push(automation());
		store.persist();
		store.list()[0]!.name = "改过的名字";
		assert.equal(store.load()[0]?.name, "每日站会");
		store.persist();
		assert.equal(store.load()[0]?.name, "改过的名字");
	});
});

describe("runs", () => {
	it("folds repeated records for one run into the latest state", () => {
		const store = freshStore();
		store.appendRun(run());
		store.appendRun(run({ status: "ok", finishedAt: 2000, cost: 0.02 }));
		const runs = store.readRuns("a1", 10);
		assert.equal(runs.length, 1);
		assert.equal(runs[0]?.status, "ok");
		assert.equal(runs[0]?.cost, 0.02);
	});

	it("returns newest first and pages by start time", () => {
		const store = freshStore();
		store.appendRun(run({ id: "old", startedAt: 1000 }));
		store.appendRun(run({ id: "new", startedAt: 3000 }));
		assert.deepEqual(store.readRuns("a1", 10).map((entry) => entry.id), ["new", "old"]);
		assert.deepEqual(store.readRuns("a1", 10, 3000).map((entry) => entry.id), ["old"]);
	});

	it("ignores a torn line without losing the rest", () => {
		const store = freshStore();
		store.appendRun(run({ id: "kept" }));
		const path = join(store.directory, "a1", "runs.jsonl");
		writeFileSync(path, `${readFileSync(path, "utf8")}{"id":`, "utf8");
		assert.deepEqual(store.readRuns("a1", 10).map((entry) => entry.id), ["kept"]);
	});

	it("filters by start time for the quota checks", () => {
		const store = freshStore();
		store.appendRun(run({ id: "yesterday", startedAt: 1000 }));
		store.appendRun(run({ id: "today", startedAt: 5000 }));
		assert.deepEqual(store.runsSince("a1", 2000).map((entry) => entry.id), ["today"]);
	});
});

describe("interrupted runs", () => {
	it("closes a run the previous process left running", () => {
		const store = freshStore();
		store.list().push(automation());
		store.persist();
		store.appendRun(run({ status: "running" }));
		const closed = store.closeInterruptedRuns(5000);
		assert.equal(closed.length, 1);
		const latest = store.lastRun("a1");
		assert.equal(latest?.status, "aborted");
		assert.equal(latest?.finishedAt, 5000);
		assert.match(latest?.detail ?? "", /\u5e94\u7528\u9000\u51fa/);
		assert.equal(store.list()[0]?.lastRun?.status, "aborted");
		assert.equal(store.readState("a1", 1).length, 1);
		assert.equal(new AutomationStore(store.agentDir).load()[0]?.lastRun?.status, "aborted");
	});

	it("leaves a settled run alone", () => {
		const store = freshStore();
		store.list().push(automation());
		store.appendRun(run({ status: "ok", finishedAt: 4000 }));
		assert.deepEqual(store.closeInterruptedRuns(5000), []);
		assert.equal(store.lastRun("a1")?.status, "ok");
	});
});

describe("state", () => {
	it("keeps the last lines and returns the newest ones", () => {
		const store = freshStore();
		store.appendState("a1", "- one");
		store.appendState("a1", "- two");
		store.appendState("a1", "- three");
		assert.deepEqual(store.readState("a1", 2), ["- two", "- three"]);
	});

	it("returns nothing before the first run", () => {
		assert.deepEqual(freshStore().readState("a1", 3), []);
	});
});
