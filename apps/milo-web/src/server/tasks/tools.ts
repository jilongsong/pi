// The five tools a session gets: plan, look, update, prove, complete.
//
// Each one turns its arguments into exactly one task event. The reducer decides
// whether that event is allowed, so a rejection reads as a rule, not as a bug.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
	EVIDENCE_LIMITS,
	type CriterionResult,
	type EvidenceType,
	type PlanStepInput,
	type Task,
	type TaskEvent,
	type TaskStatus,
	type VerificationLevel,
} from "./model.ts";
import { describeTask } from "./render.ts";
import { TaskTransitionError } from "./reducer.ts";
import type { TaskStore } from "./store.ts";

const TASK_STATUSES = ["pending", "active", "blocked", "review", "done", "cancelled"] as const;
const STEP_STATUSES = ["active", "done", "skipped"] as const;
const EVIDENCE_TYPES: readonly EvidenceType[] = [
	"test",
	"command",
	"review",
	"file",
	"commit",
	"dogfood",
	"user_acceptance",
	"external",
	"note",
];
const VERIFICATION_LEVELS: readonly VerificationLevel[] = [
	"not_verified",
	"static_read",
	"unit_test",
	"integration_test",
	"e2e_smoke",
	"release_grade_e2e",
	"pi_dogfood",
	"external_unverified",
];
const BLOCKER_KINDS = ["user", "external", "environment", "dependency", "ambiguity"] as const;

/** Task priority is a display hint; the gate treats every priority alike. */
const TaskPrioritySchema = Type.Unsafe<"low" | "normal" | "high" | "urgent">({
	type: "string",
	enum: ["low", "normal", "high", "urgent"],
});

export interface TaskToolHost {
	readonly store: TaskStore;
	/** Writes the event into the session so a restart replays it. */
	readonly persist: (customType: string, data: unknown) => void;
	/** Called after a successful mutation so the page can re-render. */
	readonly changed: () => void;
}

export function registerTaskTools(pi: ExtensionAPI, host: TaskToolHost): void {
	const { store } = host;

	const base = (taskId: string) => ({
		version: 1 as const,
		id: store.nextEventId(),
		taskId,
		createdAt: new Date().toISOString(),
	});

	/** Apply, persist, publish; a refused event becomes an error result carrying the rules. */
	const apply = (event: TaskEvent, taskId: string): TaskMutationResult => {
		try {
			store.append(event, host.persist);
		} catch (error) {
			if (!(error instanceof TaskTransitionError)) throw error;
			const task = store.state.tasks[taskId];
			const text = [`拒绝：${error.message}`, "", task ? describeTask(task) : "当前没有任务。"].join("\n");
			return { content: [{ type: "text", text }], details: undefined, isError: true };
		}
		host.changed();
		const task = store.state.tasks[taskId];
		return { content: [{ type: "text", text: task ? describeTask(task) : "" }], details: undefined };
	};

	const activeTask = (taskId: string | undefined): Task | undefined =>
		taskId ? store.state.tasks[taskId] : store.state.activeTaskId ? store.state.tasks[store.state.activeTaskId] : undefined;

	pi.registerTool({
		name: "task_plan",
		label: "制定计划",
		description:
			"Create the execution contract for non-trivial work: objective, acceptance criteria, and ordered steps. Each step must name what proves it done.",
		promptSnippet: "在动手前用 task_plan 建立执行契约（目标 / 验收标准 / 有序步骤）",
		promptGuidelines: [
			"多步骤实现、重构或排查在开始前调用 task_plan；一次性小改不需要。",
			"每个步骤只描述一个动作，并写出它的期望产物；验收标准要能被验证，不要写「实现得好」这种话。",
			"步骤只能按顺序完成，越靠后的步骤不要一次写太细；中途变化用 task_update 调整。",
		],
		parameters: Type.Object({
			title: Type.String({ description: "任务标题，一行" }),
			objective: Type.String({ description: "这个任务要达成的结果和范围" }),
			acceptance_criteria: Type.Array(Type.String(), { description: "验收标准，每条都要能给出证据" }),
			steps: Type.Array(
				Type.Object({
					text: Type.String({ description: "这一步做什么" }),
					expectedOutput: Type.String({ description: "这一步完成后能看到什么" }),
					criterionIds: Type.Optional(
						Type.Array(Type.String(), { description: "关联的验收标准 id，例如 T1-AC1；省略表示关联全部" }),
					),
					allowedActions: Type.Optional(Type.Array(Type.String(), { description: "允许的动作，最多三项" })),
				}),
				{ description: "有序步骤" },
			),
			priority: Type.Optional(TaskPrioritySchema),
			tags: Type.Optional(Type.Array(Type.String())),
		}),
		async execute(_toolCallId, params) {
			const taskId = store.nextTaskId();
			const steps: PlanStepInput[] = params.steps.map((step) => ({
				text: step.text,
				expectedOutput: step.expectedOutput,
				...(step.criterionIds ? { criterionIds: step.criterionIds } : {}),
				...(step.allowedActions ? { allowedActions: step.allowedActions } : {}),
			}));
			return apply(
				{
					...base(taskId),
					type: "task.created",
					title: params.title,
					objective: params.objective,
					acceptanceCriteria: params.acceptance_criteria,
					planSteps: steps,
					...(params.priority ? { priority: params.priority } : {}),
					...(params.tags ? { tags: params.tags } : {}),
				},
				taskId,
			);
		},
	});

	pi.registerTool({
		name: "task_focus",
		label: "当前步骤",
		description:
			"Read the execution contract: the current step, its expected output, linked criteria, recorded evidence, blockers, and the next permitted call.",
		promptSnippet: "用 task_focus 读取当前步骤锁与下一步允许的调用",
		promptGuidelines: [
			"每次压缩、切换分支、或者不确定该做什么时先调用 task_focus。",
			"只做当前步骤描述的事；要偏离就先 task_update 记录 activity 与 scope。",
		],
		parameters: Type.Object({
			task_id: Type.Optional(Type.String({ description: "缺省为当前活跃任务" })),
		}),
		async execute(_toolCallId, params) {
			const task = activeTask(params.task_id);
			if (!task) {
				return {
					content: [{ type: "text", text: "当前没有任务。多步骤工作先调用 task_plan。" }],
					details: undefined,
					isError: true,
				};
			}
			return { content: [{ type: "text", text: describeTask(task) }], details: undefined };
		},
	});

	pi.registerTool({
		name: "task_update",
		label: "更新任务",
		description:
			"Move the task forward: close or skip the current step, change status, record drift or a blocker, or clear warnings.",
		promptSnippet: "用 task_update 按顺序关闭步骤、记录偏离或阻塞",
		promptGuidelines: [
			"一次调用只做一个转换：先记证据，再关步骤，不要一次塞进多件事。",
			"step_status=done 需要这一步已有证据；没有证据先调用 task_evidence。",
			"跳过步骤必须写 reason；移动到 blocked 必须给 blocker；解除 blocked 必须写 reason。",
			"偏离当前步骤时用 activity + scope（scope_change 或 off_plan）并写 scope_reason，完成前要 resolve_warnings 清理。",
			"不要用 task_update 标记任务完成，完成只走 task_complete。",
		],
		parameters: Type.Object({
			task_id: Type.String(),
			step_id: Type.Optional(Type.String({ description: "要更新的步骤 id，必须是当前步骤" })),
			step_status: Type.Optional(Type.Unsafe<"active" | "done" | "skipped">({ type: "string", enum: [...STEP_STATUSES] })),
			step_evidence_ids: Type.Optional(Type.Array(Type.String(), { description: "关步骤时一并关联的证据 id" })),
			status: Type.Optional(Type.Unsafe<TaskStatus>({ type: "string", enum: [...TASK_STATUSES] })),
			activity: Type.Optional(Type.String({ description: "实际做了什么；给了 scope 就必填" })),
			scope: Type.Optional(
				Type.Unsafe<"within_step" | "scope_change" | "off_plan">({
					type: "string",
					enum: ["within_step", "scope_change", "off_plan"],
				}),
			),
			scope_reason: Type.Optional(Type.String({ description: "为什么偏离计划；scope_change / off_plan 必填" })),
			resolve_warnings: Type.Optional(Type.Array(Type.String(), { description: "要清理的警告前缀" })),
			blocker: Type.Optional(
				Type.Object({
					reason: Type.String(),
					blockedBy: Type.Unsafe<(typeof BLOCKER_KINDS)[number]>({ type: "string", enum: [...BLOCKER_KINDS] }),
					neededToUnblock: Type.String(),
				}),
			),
			reason: Type.Optional(Type.String({ description: "跳过步骤、取消任务或解除阻塞的理由" })),
			note: Type.Optional(Type.String()),
			next_action: Type.Optional(Type.String()),
		}),
		async execute(_toolCallId, params) {
			return apply(
				{
					...base(params.task_id),
					type: "task.updated",
					...(params.step_id ? { stepId: params.step_id } : {}),
					...(params.step_status ? { stepStatus: params.step_status } : {}),
					...(params.step_evidence_ids ? { stepEvidenceIds: params.step_evidence_ids } : {}),
					...(params.status ? { status: params.status } : {}),
					...(params.activity ? { activity: params.activity } : {}),
					...(params.scope ? { scope: params.scope } : {}),
					...(params.scope_reason ? { scopeReason: params.scope_reason } : {}),
					...(params.resolve_warnings ? { resolveWarnings: params.resolve_warnings } : {}),
					...(params.blocker ? { blocker: params.blocker } : {}),
					...(params.reason ? { reason: params.reason } : {}),
					...(params.note ? { note: params.note } : {}),
					...(params.next_action ? { nextAction: params.next_action } : {}),
				},
				params.task_id,
			);
		},
	});

	pi.registerTool({
		name: "task_evidence",
		label: "记录证据",
		description:
			"Record what proves a step or acceptance criterion, including how it was verified and what was observed. Passing evidence needs a level stronger than not_verified.",
		promptSnippet: "用 task_evidence 记录可核对的验证（命令、输出、引用）",
		promptGuidelines: [
			"证据要能被别人复现：写清来源、命令、观察到的输出和引用文件，不要只写「测试通过」。",
			"失败的运行也要记（passed=false），后面用 supersedes 指向它来表示已经修好。",
			"criterion_ids 选它证明的验收标准；step_ids 选它证明的步骤，默认只允许当前步骤。",
		],
		parameters: Type.Object({
			task_id: Type.String(),
			type: Type.Unsafe<EvidenceType>({ type: "string", enum: [...EVIDENCE_TYPES] }),
			level: Type.Unsafe<VerificationLevel>({ type: "string", enum: [...VERIFICATION_LEVELS] }),
			summary: Type.String({ maxLength: EVIDENCE_LIMITS.summary, description: "一句话说明证明了什么" }),
			passed: Type.Unsafe<"true" | "false" | "unknown">({ type: "string", enum: ["true", "false", "unknown"] }),
			references: Type.Array(Type.String({ maxLength: EVIDENCE_LIMITS.reference }), {
				description: "文件路径、命令或链接；note 类型之外至少要一条",
			}),
			criterion_ids: Type.Optional(Type.Array(Type.String())),
			step_ids: Type.Optional(Type.Array(Type.String())),
			supersedes: Type.Optional(Type.Array(Type.String(), { description: "被这次通过结果替代的失败证据 id" })),
			quality: Type.Optional(
				Type.Object({
					source: Type.Optional(Type.String({ description: "证据来自哪里，例如 node --test" })),
					reproducible: Type.Optional(Type.Boolean()),
					verifier: Type.Optional(
						Type.Unsafe<"agent" | "tool" | "user" | "external">({
							type: "string",
							enum: ["agent", "tool", "user", "external"],
						}),
					),
					command: Type.Optional(Type.String({ description: "实际执行的命令；command 类型必填" })),
					artifactRefs: Type.Optional(Type.Array(Type.String())),
					observedOutput: Type.Optional(Type.String({ description: "观察到的关键输出；command/test/dogfood 必填" })),
				}),
			),
			override_reason: Type.Optional(Type.String({ description: "证据不属于当前步骤时的理由" })),
		}),
		async execute(_toolCallId, params) {
			const evidenceId = store.nextEvidenceId(params.task_id);
			return apply(
				{
					...base(params.task_id),
					type: "task.evidence_added",
					evidence: {
						id: evidenceId,
						type: params.type,
						level: params.level,
						summary: params.summary,
						passed: params.passed === "unknown" ? "unknown" : params.passed === "true",
						references: params.references,
						...(params.quality ? { quality: params.quality } : {}),
						...(params.supersedes ? { supersedes: params.supersedes } : {}),
					},
					...(params.criterion_ids ? { criterionIds: params.criterion_ids } : {}),
					...(params.step_ids ? { stepIds: params.step_ids } : {}),
					...(params.override_reason ? { overrideReason: params.override_reason } : {}),
				},
				params.task_id,
			);
		},
	});

	pi.registerTool({
		name: "task_complete",
		label: "完成任务",
		description:
			"Close the task. Refused unless steps are closed, criteria are satisfied by linked evidence, and no recorded evidence contradicts them.",
		promptSnippet: "用 task_complete 结束任务；证据不足会被拒绝",
		promptGuidelines: [
			"只在所有步骤关闭、验收标准都有证据时调用；被拒绝就按提示补证据，不要重复同一次调用。",
			"确实无法验证时用 force_with_reason 说明缺口，这条完成会被标记为未完全验证。",
		],
		parameters: Type.Object({
			task_id: Type.String(),
			summary: Type.String({ description: "这次交付了什么" }),
			evidence_ids: Type.Array(Type.String(), { description: "支撑完成结论的证据 id" }),
			criterion_results: Type.Optional(
				Type.Array(
					Type.Object({
						criterionId: Type.String(),
						status: Type.Unsafe<"pending" | "satisfied" | "failed" | "skipped">({
							type: "string",
							enum: ["pending", "satisfied", "failed", "skipped"],
						}),
						evidenceIds: Type.Optional(Type.Array(Type.String())),
						note: Type.Optional(Type.String()),
					}),
				),
			),
			force_with_reason: Type.Optional(Type.String({ description: "强行完成的理由，会记入警告" })),
		}),
		async execute(_toolCallId, params) {
			const results: CriterionResult[] | undefined = params.criterion_results?.map((result) => ({
				criterionId: result.criterionId,
				status: result.status,
				...(result.evidenceIds ? { evidenceIds: result.evidenceIds } : {}),
				...(result.note ? { note: result.note } : {}),
			}));
			return apply(
				{
					...base(params.task_id),
					type: "task.completed",
					summary: params.summary,
					evidenceIds: params.evidence_ids,
					...(results ? { criterionResults: results } : {}),
					...(params.force_with_reason ? { forceWithReason: params.force_with_reason } : {}),
				},
				params.task_id,
			);
		},
	});
}

interface TaskMutationResult {
	content: { type: "text"; text: string }[];
	details: undefined;
	isError?: boolean;
}
