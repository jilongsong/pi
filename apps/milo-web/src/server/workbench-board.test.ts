// Board rules: which project reads as stuck, which session describes where it
// stands, and what the focus card picks. Pure functions, so no server is needed.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Project, SessionSummary } from "../contract/api.ts";
import type { Automation } from "../contract/automations.ts";
import type { UiTask } from "../contract/events.ts";
import type { WorkbenchInput } from "../contract/workbench.ts";
import { buildBoard, summarizeArgs } from "./workbench-board.ts";

const NOW = Date.UTC(2026, 10, 30, 1, 24);

function project(path: string, overrides: Partial<Project> = {}): Project {
	return {
		path,
		name: path.split(/[\\/]/).at(-1) ?? path,
		pinned: false,
		isDefault: false,
		sessionCount: 1,
		lastUsedAt: NOW - 3_600_000,
		trusted: true,
		...overrides,
	};
}

function session(id: string, projectPath: string, overrides: Partial<SessionSummary> = {}): SessionSummary {
	return {
		id,
		title: id,
		cwd: projectPath,
		projectPath,
		messageCount: 4,
		createdAt: NOW - 7_200_000,
		updatedAt: NOW - 1_800_000,
		running: false,
		persisted: true,
		...overrides,
	};
}

function task(overrides: Partial<UiTask> = {}): UiTask {
	return {
		id: "t1",
		title: "重构会话索引",
		objective: "把审批收进一个队列",
		status: "active",
		progress: 0.5,
		currentStep: "跑一次带 board 的真实会话",
		nextAction: "接上 provider",
		steps: [
			{ id: "s1", text: "写采集器", status: "done", expectedOutput: "采集器", evidenceCount: 1 },
			{ id: "s2", text: "接 provider", status: "active", expectedOutput: "会话", evidenceCount: 0 },
		],
		criteria: [],
		evidence: [],
		blockers: [],
		warnings: [],
		...overrides,
	};
}

function approval(sessionId: string, overrides: Partial<Extract<WorkbenchInput, { kind: "approval" }>> = {}) {
	return {
		kind: "approval" as const,
		id: `a-${sessionId}`,
		sessionId,
		projectPath: "C:\\work\\pi",
		projectName: "pi",
		sessionTitle: "重构会话索引",
		toolName: "bash",
		argsText: "npm run check",
		createdAt: NOW,
		deadlineAt: NOW + 300_000,
		...overrides,
	};
}

function automation(overrides: Partial<Automation> = {}): Automation {
	return {
		id: "morning",
		name: "早间汇总",
		cwd: "C:\\work\\pi",
		enabled: true,
		schedule: { kind: "cron", expr: "30 8 * * *", timeZone: "Asia/Shanghai" },
		prompt: "总结",
		access: "readOnly",
		extraTools: [],
		maxRunMinutes: 10,
		dailyRunLimit: 50,
		dailyCostLimitUsd: 2,
		overlap: "skip",
		catchUp: "once",
		misfireGraceSeconds: 600,
		consecutiveFailures: 0,
		nextRunAt: NOW + 90_000,
		createdAt: NOW,
		updatedAt: NOW,
		lastRun: {
			id: "r1",
			automationId: "morning",
			scheduledAt: NOW - 3_600_000,
			trigger: "schedule",
			status: "ok",
			startedAt: NOW - 3_600_000,
			finishedAt: NOW - 3_500_000,
			report: { status: "ok", title: "昨天没有需要处理的事", summary: "" },
		},
		...overrides,
	};
}

describe("summarizeArgs", () => {
	it("prefers a command, then a path, then compact JSON", () => {
		assert.equal(summarizeArgs({ command: "npm run check", cwd: "C:\\work" }), "npm run check");
		assert.equal(summarizeArgs({ path: "src/server/session-host.ts" }), "src/server/session-host.ts");
		assert.equal(summarizeArgs({ foo: 1 }), '{"foo":1}');
		assert.equal(summarizeArgs(undefined), "");
	});

	it("keeps one line and clips long arguments", () => {
		assert.equal(summarizeArgs({ command: "a\n\tb" }), "a b");
		const long = summarizeArgs({ command: "x".repeat(200) });
		assert.equal(long.length, 121);
		assert.ok(long.endsWith("…"));
	});
});

describe("buildBoard", () => {
	it("is empty but well formed when nothing exists", () => {
		const board = buildBoard({
			now: NOW,
			projects: [],
			sessions: [],
			tasks: new Map(),
			cards: new Map(),
			automations: [],
			inputs: [],
		});
		assert.deepEqual(board.counts, { projects: 0, running: 0, waiting: 0, automations: 0 });
		assert.equal(board.focus, null);
	});

	it("takes the contract from the newest session that has one, not the newest session", () => {
		const older = session("older", "C:\\work\\pi", { updatedAt: NOW - 600_000 });
		const newer = session("newer", "C:\\work\\pi", { updatedAt: NOW });
		const board = buildBoard({
			now: NOW,
			projects: [project("C:\\work\\pi")],
			sessions: [newer, older],
			tasks: new Map([
				["older", task()],
				["newer", null],
			]),
			cards: new Map(),
			automations: [],
			inputs: [],
		});
		const [pi] = board.projects;
		assert.equal(pi?.task?.sessionId, "older");
		assert.equal(pi?.task?.stepsDone, 1);
		assert.equal(pi?.task?.stepsTotal, 2);
		assert.equal(pi?.state, "active");
	});

	it("ignores a contract that is already finished", () => {
		const board = buildBoard({
			now: NOW,
			projects: [project("C:\\work\\pi")],
			sessions: [session("s1", "C:\\work\\pi")],
			tasks: new Map([["s1", task({ status: "done", progress: 100 })]]),
			cards: new Map(),
			automations: [],
			inputs: [],
		});
		assert.equal(board.projects[0]?.task, null);
		assert.equal(board.projects[0]?.state, "idle");
	});

	it("lets a waiting approval outrank a running session", () => {
		const board = buildBoard({
			now: NOW,
			projects: [project("C:\\work\\pi")],
			sessions: [session("s1", "C:\\work\\pi", { running: true })],
			tasks: new Map(),
			cards: new Map(),
			automations: [],
			inputs: [approval("s1")],
		});
		assert.equal(board.projects[0]?.state, "waiting");
		assert.equal(board.counts.waiting, 1);
		assert.equal(board.focus?.kind, "approval");
	});

	it("reports a blocked project when its contract has an open blocker", () => {
		const board = buildBoard({
			now: NOW,
			projects: [project("C:\\work\\pi")],
			sessions: [session("s1", "C:\\work\\pi")],
			tasks: new Map([
				["s1", task({ blockers: [{ reason: "等权限", blockedBy: "user", neededToUnblock: "开通", }] } as UiTask)],
			]),
			cards: new Map(),
			automations: [],
			inputs: [],
		});
		assert.equal(board.projects[0]?.state, "blocked");
		assert.equal(board.projects[0]?.task?.blocker, "等权限");
	});

	it("focuses the approval that expires first", () => {
		const board = buildBoard({
			now: NOW,
			projects: [project("C:\\work\\pi")],
			sessions: [session("s1", "C:\\work\\pi"), session("s2", "C:\\work\\pi")],
			tasks: new Map(),
			cards: new Map(),
			automations: [],
			inputs: [approval("s1", { deadlineAt: NOW + 200_000 }), approval("s2", { deadlineAt: NOW + 60_000 })],
		});
		assert.equal(board.focus?.kind === "approval" && board.focus.inputId, "a-s2");
	});

	it("lets a written card outrank an inferred stage but not a waiting approval", () => {
		const cards = new Map([
			[
				"c:\\work\\pi",
				{ goal: "把所有审批收进一个队列", stage: "S2 接 provider", nextStep: "跑一次真实会话", dueAt: null, updatedAt: NOW },
			],
		]);
		const board = buildBoard({
			now: NOW,
			projects: [project("C:\\work\\pi")],
			sessions: [session("s1", "C:\\work\\pi")],
			tasks: new Map([["s1", task()]]),
			cards,
			automations: [],
			inputs: [],
		});
		assert.equal(board.projects[0]?.card?.nextStep, "跑一次真实会话");
		assert.equal(board.projects[0]?.state, "active");

		const waiting = buildBoard({
			now: NOW,
			projects: [project("C:\\work\\pi")],
			sessions: [session("s1", "C:\\work\\pi")],
			tasks: new Map(),
			cards,
			automations: [],
			inputs: [approval("s1")],
		});
		assert.equal(waiting.projects[0]?.state, "waiting");
	});

	it("reads a card past its deadline as due, and an empty card as absent", () => {
		const due = buildBoard({
			now: NOW,
			projects: [project("C:\\work\\pi")],
			sessions: [],
			tasks: new Map(),
			cards: new Map([
				["c:\\work\\pi", { goal: "", stage: "", nextStep: "交周报", dueAt: NOW - 1, updatedAt: NOW }],
			]),
			automations: [],
			inputs: [],
		});
		assert.equal(due.projects[0]?.state, "due");

		const empty = buildBoard({
			now: NOW,
			projects: [project("C:\\work\\pi")],
			sessions: [],
			tasks: new Map(),
			cards: new Map([["c:\\work\\pi", { goal: " ", stage: "", nextStep: "", dueAt: null, updatedAt: NOW }]]),
			automations: [],
			inputs: [],
		});
		assert.equal(empty.projects[0]?.card, null);
		assert.equal(empty.projects[0]?.state, "idle");
	});

	it("falls back to the running session, with its contract's step", () => {
		const board = buildBoard({
			now: NOW,
			projects: [project("C:\\work\\pi")],
			sessions: [session("s1", "C:\\work\\pi", { running: true })],
			tasks: new Map([["s1", task()]]),
			cards: new Map(),
			automations: [],
			inputs: [],
		});
		assert.deepEqual(board.focus, {
			kind: "run",
			sessionId: "s1",
			projectName: "pi",
			sessionTitle: "s1",
			step: "跑一次带 board 的真实会话",
		});
	});

	it("describes an automation in words and keeps its last result", () => {
		const board = buildBoard({
			now: NOW,
			projects: [],
			sessions: [],
			tasks: new Map(),
			cards: new Map(),
			automations: [automation()],
			inputs: [],
		});
		assert.equal(board.automations[0]?.cadence, "每天 08:30");
		assert.equal(board.automations[0]?.lastStatus, "ok");
		assert.equal(board.automations[0]?.lastTitle, "昨天没有需要处理的事");
	});
});
