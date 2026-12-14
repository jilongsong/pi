// The task as the model reads it: the step lock, the links, and what it may call next.
//
// This text is the contract a person would otherwise repeat each turn ("which step,
// what counts as proof"), so it is written for the model, not for the page.

import type { Task, TaskEvidence, TaskStep } from "./model.ts";

const STEP_MARK: Record<TaskStep["status"], string> = {
	pending: " ",
	active: ">",
	done: "x",
	skipped: "-",
};

/** One block describing the whole task, ending with the next permitted call. */
export function describeTask(task: Task): string {
	const open = task.planSteps.find((step) => step.status !== "done" && step.status !== "skipped");
	const lines: string[] = [
		`任务 ${task.id}「${task.title}」· ${task.status} · ${task.progress}%`,
		`目标：${task.objective}`,
		"",
		open ? `当前步骤：${open.id} ${open.text}` : "当前步骤：无（所有步骤已结束）",
	];
	if (open) {
		lines.push(`期望产物：${open.expectedOutput}`);
		if (open.allowedActions.length > 0) lines.push(`允许的动作：${open.allowedActions.join(" / ")}`);
		lines.push("只有当前步骤可以被更新。");
	}

	lines.push("", "验收标准：");
	for (const criterion of task.acceptanceCriteria) {
		const evidence = criterion.evidenceIds.length > 0 ? `，证据 ${criterion.evidenceIds.join(",")}` : "";
		lines.push(`- ${criterion.id} [${criterion.status}] ${criterion.text}${evidence}`);
	}

	lines.push("", "步骤：");
	for (const step of task.planSteps) {
		const evidence = step.evidenceIds.length > 0 ? `，证据 ${step.evidenceIds.join(",")}` : "";
		lines.push(`- [${STEP_MARK[step.status]}] ${step.id} ${step.text}${evidence}`);
	}

	if (task.evidence.length > 0) {
		lines.push("", "已记录证据：");
		for (const evidence of task.evidence) lines.push(`- ${evidenceLine(evidence)}`);
	}

	const unresolved = task.blockers.filter((blocker) => !blocker.resolvedAt);
	if (unresolved.length > 0) {
		lines.push("", "未解除的阻塞：");
		for (const blocker of unresolved) {
			lines.push(`- ${blocker.reason}（${blocker.blockedBy}；解除条件：${blocker.neededToUnblock}）`);
		}
	}
	if (task.warnings.length > 0) {
		lines.push("", "警告（完成前必须 resolve_warnings 清理）：");
		for (const warning of task.warnings) lines.push(`- ${warning}`);
	}

	lines.push("", `下一步：${nextCall(task, open)}`);
	return lines.join("\n");
}

/** The single next call, so a weak model does not have to infer the order. */
function nextCall(task: Task, open: TaskStep | undefined): string {
	if (task.status === "done") return "任务已完成，无需继续。";
	if (open) {
		const needsEvidence = open.evidenceRequired && open.evidenceIds.length === 0;
		if (needsEvidence) {
			return `用 task_evidence 记录这一步的验证（criterion_ids 至少包含 ${open.criterionIds.join(",")}，step_ids=[${open.id}]），然后再 task_update step_id=${open.id} step_status=done`;
		}
		return `task_update step_id=${open.id} step_status=done（验证不通过就先用 task_evidence 记录失败，再决定是否重做）`;
	}
	const missing = task.acceptanceCriteria.filter(
		(criterion) => criterion.status !== "satisfied" && criterion.status !== "skipped",
	);
	if (missing.length > 0) {
		return `所有步骤已结束，但验收标准 ${missing.map((criterion) => criterion.id).join(",")} 还没有通过的证据；用 task_evidence 补证据，或用 task_update 增加后续步骤`;
	}
	return "所有步骤和验收标准都有证据，可以调用 task_complete（evidence_ids 至少包含已记录的证据编号）";
}

export function evidenceLine(evidence: TaskEvidence): string {
	const passed = evidence.passed === true ? "通过" : evidence.passed === false ? "失败" : "未知";
	const refs = evidence.references.length > 0 ? `；引用 ${evidence.references.slice(0, 3).join(", ")}` : "";
	return `${evidence.id} ${evidence.type}/${evidence.level} ${passed}：${evidence.summary}${refs}`;
}
