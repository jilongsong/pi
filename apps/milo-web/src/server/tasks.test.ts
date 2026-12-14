// The task gates: what the model may claim, and what it must prove first.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { createTasksExtension, TaskView } from "./tasks/index.ts";
import { createEmptyState, type TaskEvent, type TaskState } from "./tasks/model.ts";
import { projectTask } from "./tasks/project.ts";
import { reduceTaskState, replayTaskEvents, TaskTransitionError } from "./tasks/reducer.ts";

let seq = 0;
const at = new Date("2026-01-01T00:00:00.000Z").toISOString();

function base(taskId = "T1") {
	seq += 1;
	return { version: 1 as const, id: `evt${seq}`, taskId, createdAt: at };
}

function plan(overrides: Partial<Extract<TaskEvent, { type: "task.created" }>> = {}): TaskEvent {
	return {
		...base(),
		type: "task.created",
		title: "移植任务",
		objective: "把 pi-tasks 的五个工具接进 milo-web",
		acceptanceCriteria: ["计划能建立", "证据能记录"],
		planSteps: [
			{ text: "写 state", expectedOutput: "一份可回放的状态" },
			{ text: "写工具", expectedOutput: "五个工具能调用" },
		],
		...overrides,
	};
}

function evidence(passed: boolean, overrides: Record<string, unknown> = {}): TaskEvent {
	seq += 1;
	return {
		...base(),
		type: "task.evidence_added",
		evidence: {
			id: `T1-E${seq}`,
			type: "command",
			level: "unit_test",
			summary: "node --test 通过",
			passed,
			references: ["src/server/tasks.test.ts"],
			quality: {
				source: "node --test",
				reproducible: true,
				verifier: "tool",
				command: "node --test src/server/tasks.test.ts",
				artifactRefs: ["src/server/tasks.test.ts"],
				observedOutput: "pass 7",
			},
		},
		criterionIds: ["T1-AC1"],
		...overrides,
	} as TaskEvent;
}

function apply(state: TaskState, events: readonly TaskEvent[]): TaskState {
	return events.reduce((current, event) => reduceTaskState(current, event), state);
}

test("一份计划按顺序激活第一步", () => {
	const state = apply(createEmptyState(), [plan()]);
	const task = state.tasks["T1"];
	assert.ok(task);
	assert.equal(task.planSteps.length, 2);
	assert.equal(task.planSteps[0]?.status, "active");
	assert.equal(task.planSteps[1]?.status, "pending");
	assert.equal(task.currentStep, "写 state");
	assert.equal(state.activeTaskId, "T1");
});

test("没有证据的步骤不能标记完成", () => {
	const state = apply(createEmptyState(), [plan()]);
	assert.throws(
		() =>
			reduceTaskState(state, {
				...base(),
				type: "task.updated",
				stepId: "T1-S1",
				stepStatus: "done",
			}),
		(error: unknown) => error instanceof TaskTransitionError && /requires evidence/.test(error.message),
	);
});

test("跳步被拒绝", () => {
	const state = apply(createEmptyState(), [plan()]);
	assert.throws(
		() =>
			reduceTaskState(state, {
				...base(),
				type: "task.updated",
				stepId: "T1-S2",
				stepStatus: "done",
			}),
		(error: unknown) => error instanceof TaskTransitionError && /before T1-S1/.test(error.message),
	);
});

test("通过但未验证的证据被拒绝", () => {
	const state = apply(createEmptyState(), [plan()]);
	const passing = evidence(true, {
		evidence: {
			id: "T1-E9",
			type: "test",
			level: "not_verified",
			summary: "看起来没问题",
			passed: true,
			references: ["docs/x.md"],
		},
	});
	assert.throws(
		() => reduceTaskState(state, passing),
		(error: unknown) => error instanceof TaskTransitionError && /stronger than not_verified/.test(error.message),
	);
});

test("证据同时满足验收标准并挂到指定步骤", () => {
	const linked = evidence(true, { stepIds: ["T1-S1"] });
	const state = apply(createEmptyState(), [plan(), linked]);
	const task = state.tasks["T1"];
	assert.ok(task);
	assert.equal(task.evidence.length, 1);
	assert.equal(task.acceptanceCriteria[0]?.status, "satisfied");
	assert.equal(task.planSteps[0]?.evidenceIds.length, 1);
	// Both steps inherit every criterion, so the shared criterion cannot pick one:
	// without step_ids the evidence would land on neither.
	const unlinked = apply(createEmptyState(), [plan(), evidence(true)]);
	assert.deepEqual(unlinked.tasks["T1"]?.planSteps[0]?.evidenceIds, []);
});

test("全部关掉之后才允许完成，且完成要求证据", () => {
	const planned = apply(createEmptyState(), [plan()]);
	const withProof = reduceTaskState(planned, evidence(true, { stepIds: ["T1-S1"] }));
	const stepOne = reduceTaskState(withProof, {
		...base(),
		type: "task.updated",
		stepId: "T1-S1",
		stepStatus: "done",
	});
	assert.equal(stepOne.tasks["T1"]?.planSteps[1]?.status, "active");

	const second = reduceTaskState(
		stepOne,
		evidence(true, { criterionIds: ["T1-AC2"], stepIds: ["T1-S2"] }),
	);
	const closed = reduceTaskState(second, {
		...base(),
		type: "task.updated",
		stepId: "T1-S2",
		stepStatus: "done",
	});
	assert.throws(
		() =>
			reduceTaskState(closed, {
				...base(),
				type: "task.completed",
				summary: "完成",
				evidenceIds: ["T1-E404"],
			}),
		(error: unknown) => error instanceof TaskTransitionError && /not found/.test(error.message),
	);

	const recorded = (closed.tasks["T1"]?.evidence ?? []).map((item) => item.id);
	const done = reduceTaskState(closed, {
		...base(),
		type: "task.completed",
		summary: "完成",
		evidenceIds: recorded,
	});
	assert.equal(done.tasks["T1"]?.status, "done");
	assert.equal(done.tasks["T1"]?.progress, 100);
});

test("回放分支得到同一份任务", () => {
	const events = [plan(), evidence(true)];
	const live = apply(createEmptyState(), events);
	const replayed = replayTaskEvents(events as never);
	assert.deepEqual(projectTask(replayed), projectTask(live));
});

// --- wiring: the extension registers the five tools and publishes a projection ---

type Registered = { definition: ToolDefinition; name: string };

/** A test double for the slice of ExtensionAPI this extension touches. */
function fakePi() {
	const tools: Registered[] = [];
	const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
	const entries: { customType: string; data: unknown }[] = [];
	const branches: unknown[] = [];
	const api = {
		registerTool: (definition: ToolDefinition) => tools.push({ definition, name: definition.name }),
		on: (event: string, handler: (event: unknown, ctx: unknown) => unknown) => {
			handlers.set(event, handler);
			return () => {};
		},
		appendEntry: (customType: string, data: unknown) => entries.push({ customType, data }),
	} as unknown as ExtensionAPI;
	const ctx = { sessionManager: { getBranch: () => branches }, ui: { notify: () => {} } };
	return { api, tools, handlers, entries, ctx };
}

test("扩展注册五个工具，并把计划投影给页面", async () => {
	const view = new TaskView();
	const changes: number[] = [];
	view.watch(() => changes.push(1));
	const harness = fakePi();
	const extension = createTasksExtension(view);
	if (typeof extension === "function") throw new Error("the tasks extension is declared with a name");
	extension.factory(harness.api);
	await harness.handlers.get("session_start")?.({ reason: "startup" }, harness.ctx);

	assert.deepEqual(
		harness.tools.map((tool) => tool.name).sort(),
		["task_complete", "task_evidence", "task_focus", "task_plan", "task_update"],
	);
	const beforePlan = view.task;
	// `assert.equal` narrows its first argument, so read through a local.
	assert.equal(beforePlan, null);

	const plan = harness.tools.find((tool) => tool.name === "task_plan")?.definition;
	assert.ok(plan?.execute);
	// The plan tool never reads its tool context; a bare object stands in for it.
	const toolContext = {} as unknown as Parameters<NonNullable<typeof plan.execute>>[4];
	const result = await plan.execute(
		"call-1",
		{
			title: "移植 pi-tasks",
			objective: "接进 milo-web",
			acceptance_criteria: ["计划能建立"],
			steps: [{ text: "写状态", expectedOutput: "可回放的状态" }],
		},
		undefined,
		undefined,
		toolContext,
	);
	assert.equal(result.isError, undefined);
	assert.equal(harness.entries.length, 1);
	assert.equal(harness.entries[0]?.customType, "milo-tasks:event");
	const planned = view.task;
	assert.ok(planned);
	assert.equal(planned.steps.length, 1);
	assert.ok(changes.length > 0);

	// The same event replays from the branch into a fresh view.
	harness.ctx.sessionManager.getBranch = () => [
		{ type: "custom", id: "e1", customType: "milo-tasks:event", data: harness.entries[0]?.data },
	];
	await harness.handlers.get("session_start")?.({ reason: "resume" }, harness.ctx);
	const replayed = view.task;
	assert.ok(replayed);
	assert.equal(replayed.id, "T1");
	assert.equal(replayed.status, "active");
});
