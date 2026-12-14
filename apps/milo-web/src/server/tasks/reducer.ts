// The gate between what the model claims and what the task state records.
//
// Every tool mutation becomes an event; this file is the only place that decides
// whether an event is allowed. Ported from pi-tasks 0.3.1 `reducer.ts` with the
// decomposition and semantic-assessment paths removed: here a plan step is created
// atomic, so "done without evidence" and "skip ahead" stay the only step gates.

import {
	type AcceptanceCriterion,
	type CriterionResult,
	createEmptyState,
	EVIDENCE_LIMITS,
	type EvidenceQuality,
	type EvidenceType,
	type PlanStepInput,
	type Task,
	type TaskEvent,
	type TaskEvidence,
	type TaskEvidenceAddedEvent,
	type TaskState,
	type TaskStatus,
	type TaskStep,
	type TaskUpdatedEvent,
} from "./model.ts";

const TERMINAL_STATUSES: readonly TaskStatus[] = ["done", "cancelled"];

/** Allowed task status moves; anything else is rejected with the pair in the message. */
const STATUS_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
	pending: ["active", "cancelled"],
	active: ["blocked", "review", "done", "cancelled"],
	blocked: ["active", "cancelled"],
	review: ["active", "done", "blocked", "cancelled"],
	done: [],
	cancelled: [],
};

/** Evidence types whose claim is only checkable when the command and its output are recorded. */
const OUTPUT_EVIDENCE_TYPES: readonly EvidenceType[] = ["command", "test", "dogfood"];

export class TaskTransitionError extends Error {
	readonly code: string | undefined;

	constructor(message: string, code?: string) {
		super(message);
		this.name = "TaskTransitionError";
		this.code = code;
	}
}

/** Apply one event, or throw `TaskTransitionError` naming the rule that refused it. */
export function reduceTaskState(state: TaskState, event: TaskEvent): TaskState {
	validateEventEnvelope(event);
	const next = cloneState(state);
	switch (event.type) {
		case "task.created":
			createTask(next, event);
			break;
		case "task.updated":
			updateTask(next, event);
			break;
		case "task.evidence_added":
			addEvidence(next, event);
			break;
		case "task.completed":
			completeTask(next, event);
			break;
		case "task.cancelled":
			cancelTask(next, event);
			break;
	}
	next.events = [...state.events, event];
	next.lastUpdatedAt = event.createdAt;
	return next;
}

/** Fold every event in order; a caller replaying a branch starts from empty. */
export function replayTaskEvents(events: readonly TaskEvent[]): TaskState {
	return events.reduce((state, event) => reduceTaskState(state, event), createEmptyState());
}

function createTask(state: TaskState, event: Extract<TaskEvent, { type: "task.created" }>): void {
	if (state.tasks[event.taskId]) throw new TaskTransitionError(`Task ${event.taskId} already exists`);
	if (!event.title.trim()) throw new TaskTransitionError("Task title is required");
	if (!event.objective.trim()) throw new TaskTransitionError("Task objective is required");
	if (event.acceptanceCriteria.length === 0) {
		throw new TaskTransitionError("At least one acceptance criterion is required");
	}

	const acceptanceCriteria: AcceptanceCriterion[] = event.acceptanceCriteria.map((text, index) => {
		if (!text.trim()) throw new TaskTransitionError("Acceptance criteria cannot be blank");
		return { id: `${event.taskId}-AC${index + 1}`, text, status: "pending", evidenceIds: [] };
	});
	const criterionIds = acceptanceCriteria.map((criterion) => criterion.id);
	const activate = event.activate ?? true;
	const planSteps = createSteps(event.taskId, readStepInputs(event.planSteps), criterionIds, event.createdAt, activate);

	const task: Task = {
		id: event.taskId,
		title: event.title,
		objective: event.objective,
		status: activate ? "active" : "pending",
		priority: event.priority ?? "normal",
		progress: activate ? 1 : 0,
		planSteps,
		acceptanceCriteria,
		evidence: [],
		blockers: [],
		warnings: [],
		tags: event.tags ?? [],
		createdAt: event.createdAt,
		updatedAt: event.createdAt,
	};
	const activeStep = openStep(task);
	if (activeStep) {
		task.currentStep = activeStep.text;
		task.nextAction = activeStep.text;
	}
	if (activate) {
		for (const existing of Object.values(state.tasks)) {
			if (existing.status === "active") existing.status = "pending";
		}
		state.activeTaskId = task.id;
	}
	state.tasks[task.id] = task;
}

function updateTask(state: TaskState, event: TaskUpdatedEvent): void {
	const task = requireTask(state, event.taskId);
	const previousStatus = task.status;
	if (event.status) validateStatusTransition(task, event.status, event);
	if (event.stepId || event.stepStatus) updatePlanStep(task, event);
	recordScopeSignal(task, event);
	if (event.progress !== undefined) task.progress = clampProgress(event.progress);
	if (event.currentStep !== undefined) {
		const open = openStep(task);
		if (open && event.currentStep.trim() !== open.text) {
			throw new TaskTransitionError(`Current step must remain ${open.id}: ${open.text}`);
		}
		task.currentStep = event.currentStep;
	}
	if (event.nextAction !== undefined) task.nextAction = event.nextAction;
	if (event.blocker) task.blockers.push({ ...event.blocker, since: event.createdAt });
	if (event.resolveWarnings) resolveWarnings(task, event.resolveWarnings);
	if (event.status) applyStatusChange(state, task, event.status, event.createdAt);
	if (previousStatus === "blocked" && event.status === "active") {
		for (const blocker of task.blockers) if (!blocker.resolvedAt) blocker.resolvedAt = event.createdAt;
	}
	recalculateProgress(task);
	task.updatedAt = event.createdAt;
}

function addEvidence(state: TaskState, event: TaskEvidenceAddedEvent): void {
	const task = requireTask(state, event.taskId);
	const input = event.evidence;
	const evidence: TaskEvidence = {
		id: input.id,
		type: input.type,
		level: input.level,
		summary: input.summary.trim(),
		passed: input.passed,
		references: input.references ?? [],
		quality: normalizeQuality(input.quality, input),
		...(input.supersedes && input.supersedes.length > 0 ? { supersedes: input.supersedes } : {}),
		createdAt: event.createdAt,
	};
	validateEvidence(evidence);

	const criterionIds = event.criterionIds ?? [];
	const stepIds = event.stepIds ?? [];
	const duplicate = findDuplicateEvidence(task, evidence);
	if (duplicate) {
		linkCriteria(task, duplicate, criterionIds);
		linkSteps(task, duplicate, stepIds, event.overrideReason);
		if (stepIds.length === 0) linkMatchingSteps(task, duplicate, criterionIds, event.overrideReason);
		recalculateProgress(task);
		task.updatedAt = event.createdAt;
		return;
	}

	task.evidence.push(evidence);
	linkCriteria(task, evidence, criterionIds);
	linkSteps(task, evidence, stepIds, event.overrideReason);
	if (stepIds.length === 0) linkMatchingSteps(task, evidence, criterionIds, event.overrideReason);
	validateSupersedes(task, evidence);
	recalculateProgress(task);
	task.updatedAt = event.createdAt;
}

function completeTask(state: TaskState, event: Extract<TaskEvent, { type: "task.completed" }>): void {
	const task = requireTask(state, event.taskId);
	validateStatusTransition(task, "done", event);
	for (const result of event.criterionResults ?? []) applyCriterionResult(task, result);
	const evidenceIds = unique(event.evidenceIds);
	validateCompletion(task, evidenceIds, event.forceWithReason);

	applyStatusChange(state, task, "done", event.createdAt);
	task.progress = 100;
	task.completedAt = event.createdAt;
	task.completionSummary = event.summary;
	if (event.forceWithReason) task.warnings.push(`forced completion: ${event.forceWithReason}`);
	task.updatedAt = event.createdAt;
}

function cancelTask(state: TaskState, event: Extract<TaskEvent, { type: "task.cancelled" }>): void {
	if (!event.reason.trim()) throw new TaskTransitionError("Cancellation reason is required");
	const task = requireTask(state, event.taskId);
	validateStatusTransition(task, "cancelled", event);
	applyStatusChange(state, task, "cancelled", event.createdAt);
	task.cancelledAt = event.createdAt;
	task.updatedAt = event.createdAt;
}

function applyCriterionResult(task: Task, result: CriterionResult): void {
	const criterion = requireCriterion(task, result.criterionId);
	if (result.status === "satisfied" && (result.evidenceIds ?? []).length === 0) {
		throw new TaskTransitionError(`Criterion ${criterion.id} cannot be satisfied without evidence`);
	}
	if (result.status === "skipped" && !result.note?.trim()) {
		throw new TaskTransitionError(`Criterion ${criterion.id} skipped status requires a note`);
	}
	criterion.status = result.status;
	criterion.evidenceIds = unique([...criterion.evidenceIds, ...(result.evidenceIds ?? [])]);
	if (result.note !== undefined) criterion.note = result.note;
}

/** A plan without steps has nothing to gate, so creation refuses it. */
function readStepInputs(steps: readonly PlanStepInput[]): readonly PlanStepInput[] {
	if (steps.length === 0) throw new TaskTransitionError("At least one ordered plan step is required");
	return steps;
}

function createSteps(
	taskId: string,
	inputs: readonly PlanStepInput[],
	criterionIds: readonly string[],
	createdAt: string,
	activate: boolean,
): TaskStep[] {
	const steps: TaskStep[] = [];
	const failures: string[] = [];
	for (const [index, input] of inputs.entries()) {
		try {
			steps.push(createStep(taskId, input, index, criterionIds, createdAt, activate));
		} catch (error) {
			if (!(error instanceof TaskTransitionError)) throw error;
			failures.push(`Plan step ${index + 1}: ${error.message}`);
		}
	}
	if (failures.length > 0) throw new TaskTransitionError(`Plan validation failed:\n- ${failures.join("\n- ")}`);
	return steps;
}

function createStep(
	taskId: string,
	input: PlanStepInput,
	index: number,
	criterionIds: readonly string[],
	createdAt: string,
	activate: boolean,
): TaskStep {
	const text = input.text.trim();
	const expectedOutput = input.expectedOutput.trim();
	if (!text) throw new TaskTransitionError("steps cannot be blank");
	if (!expectedOutput) throw new TaskTransitionError("expectedOutput is required");

	const linked = unique(input.criterionIds && input.criterionIds.length > 0 ? input.criterionIds : criterionIds);
	for (const criterionId of linked) {
		if (!criterionIds.includes(criterionId)) throw new TaskTransitionError(`references unknown criterion ${criterionId}`);
	}
	if (linked.length === 0) throw new TaskTransitionError("requires at least one criterion link");
	const allowedActions = input.allowedActions ?? [];
	if (allowedActions.length > 3) throw new TaskTransitionError("allowedActions are too broad; use at most three");

	const status = index === 0 && activate ? "active" : "pending";
	return {
		id: `${taskId}-S${index + 1}`,
		text,
		expectedOutput,
		status,
		criterionIds: linked,
		evidenceIds: [],
		evidenceRequired: true,
		allowedActions,
		...(status === "active" ? { startedAt: createdAt } : {}),
	};
}

/**
 * Only the current open step moves, in order. `done` needs the step's evidence, and
 * `skipped` needs a recorded reason, so a plan cannot be closed by walking past it.
 */
function updatePlanStep(task: Task, event: TaskUpdatedEvent): void {
	if (!event.stepId || !event.stepStatus) {
		throw new TaskTransitionError("Updating a plan step requires stepId and stepStatus");
	}
	const current = openStep(task);
	if (!current) throw new TaskTransitionError(`Task ${task.id} has no open plan steps`);
	if (event.stepId !== current.id) {
		throw new TaskTransitionError(`Plan step ${event.stepId} cannot be updated before ${current.id}`);
	}
	if (event.stepStatus === "pending") throw new TaskTransitionError("Plan steps cannot move back to pending");
	if (event.stepStatus === "skipped" && !event.reason?.trim() && !event.note?.trim()) {
		throw new TaskTransitionError("Skipping a plan step requires a reason");
	}
	for (const evidenceId of event.stepEvidenceIds ?? []) requireEvidence(task, evidenceId);

	const evidenceIds = unique([...current.evidenceIds, ...(event.stepEvidenceIds ?? [])]);
	if (event.stepStatus === "done" && current.evidenceRequired && evidenceIds.length === 0) {
		throw new TaskTransitionError(`Plan step ${current.id} requires evidence before done`);
	}
	current.status = event.stepStatus;
	current.evidenceIds = evidenceIds;
	if (event.note !== undefined) current.note = event.note;
	if (event.stepStatus === "active") {
		current.startedAt ??= event.createdAt;
		task.currentStep = current.text;
		task.nextAction = current.text;
		return;
	}

	current.completedAt = event.createdAt;
	const next = openStep(task);
	if (next) {
		next.status = "active";
		next.startedAt ??= event.createdAt;
		task.currentStep = next.text;
		task.nextAction = next.text;
		return;
	}
	task.currentStep = undefined;
	task.nextAction = undefined;
}

/** Work outside the current step is allowed only when it is named, and it becomes a warning. */
function recordScopeSignal(task: Task, event: TaskUpdatedEvent): void {
	if (!event.activity && !event.scope) return;
	if (!event.activity?.trim()) {
		throw new TaskTransitionError("Scope updates require an activity", "scope_activity_required");
	}
	const scope = event.scope ?? "within_step";
	if (scope !== "within_step" && !event.scopeReason?.trim()) {
		throw new TaskTransitionError("Scope change or off-plan activity requires scopeReason", "scope_reason_required");
	}
	if (scope !== "within_step") task.warnings.push(`${scope}: ${event.activity.trim()} (${event.scopeReason?.trim()})`);
}

function resolveWarnings(task: Task, warnings: readonly string[]): void {
	for (const warning of warnings) {
		const trimmed = warning.trim();
		if (!trimmed) continue;
		const before = task.warnings.length;
		task.warnings = task.warnings.filter((existing) => existing !== trimmed && !existing.startsWith(trimmed));
		if (task.warnings.length === before) throw new TaskTransitionError(`Warning not found: ${trimmed}`);
	}
}

function validateEvidence(evidence: TaskEvidence): void {
	if (!evidence.summary) throw new TaskTransitionError("Evidence summary is required");
	if (evidence.summary.length > EVIDENCE_LIMITS.summary) {
		throw new TaskTransitionError(`Evidence summary exceeds ${EVIDENCE_LIMITS.summary} characters`);
	}
	for (const reference of evidence.references) {
		if (reference.length > EVIDENCE_LIMITS.reference) {
			throw new TaskTransitionError(`Evidence reference exceeds ${EVIDENCE_LIMITS.reference} characters`);
		}
	}
	if (evidence.quality.source.length > EVIDENCE_LIMITS.reference) {
		throw new TaskTransitionError(`Evidence source exceeds ${EVIDENCE_LIMITS.reference} characters`);
	}
	if (evidence.quality.command && evidence.quality.command.length > EVIDENCE_LIMITS.reference) {
		throw new TaskTransitionError(`Evidence command exceeds ${EVIDENCE_LIMITS.reference} characters`);
	}
	if (evidence.quality.observedOutput && evidence.quality.observedOutput.length > EVIDENCE_LIMITS.observedOutput) {
		throw new TaskTransitionError(`Evidence observedOutput exceeds ${EVIDENCE_LIMITS.observedOutput} characters`);
	}
	if (evidence.passed === true && evidence.type !== "note" && evidence.level === "not_verified") {
		throw new TaskTransitionError("Passing evidence requires a verification level stronger than not_verified");
	}
	const issues = qualityIssues(evidence);
	if (issues.length > 0) {
		throw new TaskTransitionError(`Evidence failed quality gate: ${issues.join("; ")}`);
	}
	if (evidence.type !== "note" && evidence.references.length === 0) {
		throw new TaskTransitionError("Evidence requires at least one reference for traceability");
	}
}

/** Fill what the model left out, then let the gate judge the result rather than the input. */
function normalizeQuality(
	quality: Partial<EvidenceQuality> | undefined,
	input: { type: EvidenceType; references?: string[] },
): EvidenceQuality {
	const artifactRefs = quality?.artifactRefs ?? input.references ?? [];
	return {
		source: quality?.source?.trim() || input.type,
		reproducible: quality?.reproducible ?? artifactRefs.length > 0,
		verifier: quality?.verifier ?? "agent",
		...(quality?.command ? { command: quality.command.trim() } : {}),
		artifactRefs,
		...(quality?.observedOutput ? { observedOutput: quality.observedOutput.trim() } : {}),
	};
}

function qualityIssues(evidence: TaskEvidence): string[] {
	const issues: string[] = [];
	if (!evidence.quality.source.trim()) issues.push("source is required");
	if (!evidence.quality.reproducible) issues.push("evidence must be reproducible");
	if (evidence.quality.artifactRefs.length === 0) issues.push("artifactRefs are required");
	if (OUTPUT_EVIDENCE_TYPES.includes(evidence.type) && !evidence.quality.observedOutput?.trim()) {
		issues.push("observedOutput is required for command/test/dogfood evidence");
	}
	if (evidence.type === "command" && !evidence.quality.command?.trim()) {
		issues.push("command is required for command evidence");
	}
	return issues;
}

function linkCriteria(task: Task, evidence: TaskEvidence, criterionIds: readonly string[]): void {
	for (const criterionId of criterionIds) {
		const criterion = requireCriterion(task, criterionId);
		if (evidence.passed === true) {
			criterion.status = "satisfied";
			criterion.evidenceIds = unique([...criterion.evidenceIds, evidence.id]);
		} else if (evidence.passed === false) {
			criterion.status = "failed";
			criterion.evidenceIds = unique([...criterion.evidenceIds, evidence.id]);
		}
	}
}

/** Evidence for a criterion that exactly one step owns is that step's evidence. */
function linkMatchingSteps(
	task: Task,
	evidence: TaskEvidence,
	criterionIds: readonly string[],
	overrideReason: string | undefined,
): void {
	if (criterionIds.length === 0) return;
	const matching = task.planSteps.filter((step) => step.criterionIds.some((id) => criterionIds.includes(id)));
	if (matching.length !== 1) return;
	const step = matching[0];
	if (!step) return;
	validateStepLock(task, [step.id], overrideReason);
	step.evidenceIds = unique([...step.evidenceIds, evidence.id]);
}

function linkSteps(
	task: Task,
	evidence: TaskEvidence,
	stepIds: readonly string[],
	overrideReason: string | undefined,
): void {
	validateStepLock(task, stepIds, overrideReason);
	for (const stepId of stepIds) {
		const step = requireStep(task, stepId);
		step.evidenceIds = unique([...step.evidenceIds, evidence.id]);
	}
}

function validateStepLock(task: Task, stepIds: readonly string[], overrideReason: string | undefined): void {
	if (stepIds.length === 0) return;
	const current = openStep(task);
	if (!current) return;
	const outside = stepIds.filter((stepId) => stepId !== current.id);
	if (outside.length > 0 && !overrideReason?.trim()) {
		throw new TaskTransitionError(
			`Evidence step_ids must target current step ${current.id}; overrideReason is required for ${outside.join(",")}`,
		);
	}
}

/** Only a later passing run replaces failed evidence, and it must carry the same links. */
function validateSupersedes(task: Task, evidence: TaskEvidence): void {
	const supersededIds = evidence.supersedes ?? [];
	if (supersededIds.length === 0) return;
	if (evidence.passed !== true) {
		throw new TaskTransitionError(`Evidence ${evidence.id} must pass to supersede failed evidence`);
	}
	for (const supersededId of unique(supersededIds)) {
		const superseded = requireEvidence(task, supersededId);
		if (superseded.passed !== false) {
			throw new TaskTransitionError(`Evidence ${evidence.id} can only supersede failed evidence ${supersededId}`);
		}
		if (Date.parse(evidence.createdAt) <= Date.parse(superseded.createdAt)) {
			throw new TaskTransitionError(`Evidence ${evidence.id} must be later than superseded evidence ${supersededId}`);
		}
		for (const criterion of task.acceptanceCriteria) {
			if (criterion.evidenceIds.includes(supersededId) && !criterion.evidenceIds.includes(evidence.id)) {
				throw new TaskTransitionError(
					`Evidence ${evidence.id} must link criterion ${criterion.id} to supersede evidence ${supersededId}`,
				);
			}
		}
		for (const step of task.planSteps) {
			if (step.evidenceIds.includes(supersededId) && !step.evidenceIds.includes(evidence.id)) {
				throw new TaskTransitionError(
					`Evidence ${evidence.id} must link step ${step.id} to supersede evidence ${supersededId}`,
				);
			}
		}
	}
}

/** The completion gate: what "done" is allowed to mean without a forced reason. */
function validateCompletion(task: Task, evidenceIds: readonly string[], forceReason: string | undefined): void {
	const forced = Boolean(forceReason?.trim());
	const unresolvedBlocker = task.blockers.find((blocker) => !blocker.resolvedAt);
	if (unresolvedBlocker && !forced) {
		throw new TaskTransitionError(`Task ${task.id} has unresolved blocker: ${unresolvedBlocker.reason}`);
	}
	const openStep = task.planSteps.find((step) => step.status !== "done" && step.status !== "skipped");
	if (openStep && !forced) throw new TaskTransitionError(`Plan step ${openStep.id} is not complete`);
	if (task.evidence.length === 0 && !forced) throw new TaskTransitionError(`Task ${task.id} has no evidence`);

	const drift = task.warnings.find((warning) => /^(off_plan|scope_change):/.test(warning));
	if (drift && !forced) throw new TaskTransitionError(`Task ${task.id} has unresolved scope drift: ${drift}`);

	const cited = evidenceIds.length > 0 ? evidenceIds.map((id) => requireEvidence(task, id)) : task.evidence;
	if (cited.length === 0 && !forced) throw new TaskTransitionError("Completion evidence IDs are required");
	if (!forced && cited.every((item) => item.level === "not_verified")) {
		throw new TaskTransitionError("Completion requires verification stronger than not_verified");
	}

	for (const criterion of task.acceptanceCriteria) {
		if (criterion.status !== "satisfied" && criterion.status !== "skipped" && !forced) {
			throw new TaskTransitionError(`Criterion ${criterion.id} is not satisfied`);
		}
		if (criterion.status === "satisfied" && criterion.evidenceIds.length === 0) {
			throw new TaskTransitionError(`Criterion ${criterion.id} is satisfied without evidence`);
		}
		for (const evidenceId of criterion.evidenceIds) {
			if (hasBlockingFailedEvidence(task, evidenceId, { criterionId: criterion.id }) && !forced) {
				throw new TaskTransitionError(`Criterion ${criterion.id} has unresolved failing evidence ${evidenceId}`);
			}
		}
	}

	for (const step of task.planSteps) {
		if (step.evidenceRequired && step.status === "done" && step.evidenceIds.length === 0 && !forced) {
			throw new TaskTransitionError(`Plan step ${step.id} is done without step evidence`);
		}
		for (const evidenceId of step.evidenceIds) {
			const issues = qualityIssues(requireEvidence(task, evidenceId));
			if (issues.length > 0) {
				throw new TaskTransitionError(`Plan step ${step.id} evidence failed quality gate: ${issues.join("; ")}`);
			}
			if (hasBlockingFailedEvidence(task, evidenceId, { stepId: step.id }) && !forced) {
				throw new TaskTransitionError(`Plan step ${step.id} has unresolved failing evidence ${evidenceId}`);
			}
		}
	}
}

/** A failed run blocks its scope until a later passing run supersedes it in that same scope. */
function hasBlockingFailedEvidence(
	task: Task,
	evidenceId: string,
	scope: { criterionId: string } | { stepId: string },
): boolean {
	const evidence = requireEvidence(task, evidenceId);
	if (evidence.passed !== false) return false;
	return !task.evidence.some(
		(candidate) =>
			candidate.passed === true &&
			(candidate.supersedes ?? []).includes(evidenceId) &&
			Date.parse(candidate.createdAt) > Date.parse(evidence.createdAt) &&
			isLinkedToScope(task, candidate.id, scope),
	);
}

function isLinkedToScope(task: Task, evidenceId: string, scope: { criterionId: string } | { stepId: string }): boolean {
	if ("criterionId" in scope) return requireCriterion(task, scope.criterionId).evidenceIds.includes(evidenceId);
	return requireStep(task, scope.stepId).evidenceIds.includes(evidenceId);
}

function validateStatusTransition(
	task: Task,
	next: TaskStatus,
	event: TaskEvent,
): void {
	const current = task.status;
	if (current === next) return;
	if (TERMINAL_STATUSES.includes(current)) {
		throw new TaskTransitionError(`Task ${task.id} is ${current} and cannot transition to ${next}`);
	}
	if (!STATUS_TRANSITIONS[current].includes(next)) {
		throw new TaskTransitionError(`Invalid transition for ${task.id}: ${current} -> ${next}`);
	}
	const update = event.type === "task.updated" ? event : undefined;
	if (next === "done" && update) throw new TaskTransitionError("Use task_complete to mark a task done");
	if (next === "cancelled" && update && !update.reason?.trim()) {
		throw new TaskTransitionError("Cancelling a task requires a reason");
	}
	if (next === "blocked" && update && !update.blocker) {
		throw new TaskTransitionError("Blocking a task requires blocker details");
	}
	if (next === "active" && current === "blocked" && update && !update.reason?.trim()) {
		throw new TaskTransitionError("Unblocking a task requires a reason");
	}
	if (next === "review" && update && task.progress === 0 && task.evidence.length === 0) {
		throw new TaskTransitionError("Moving to review requires progress or evidence");
	}
}

function applyStatusChange(state: TaskState, task: Task, status: TaskStatus, timestamp: string): void {
	if (status === "active") {
		for (const existing of Object.values(state.tasks)) {
			if (existing.id !== task.id && existing.status === "active") existing.status = "pending";
		}
		state.activeTaskId = task.id;
	} else if (state.activeTaskId === task.id) {
		state.activeTaskId = undefined;
	}
	task.status = status;
	if (status === "done") task.progress = 100;
	task.updatedAt = timestamp;
}

/** Progress only rises: a reopened step must not make the bar jump backwards. */
function recalculateProgress(task: Task): void {
	if (task.status === "done") {
		task.progress = 100;
		return;
	}
	if (task.status === "cancelled") return;
	task.progress = Math.max(task.progress, deriveProgress(task));
}

function deriveProgress(task: Task): number {
	const scores: number[] = [];
	if (task.planSteps.length > 0) {
		const closed = task.planSteps.filter((step) => step.status === "done" || step.status === "skipped").length;
		scores.push(closed / task.planSteps.length);
	}
	if (task.acceptanceCriteria.length > 0) {
		const closed = task.acceptanceCriteria.filter(
			(criterion) => criterion.status === "satisfied" || criterion.status === "skipped",
		).length;
		scores.push(closed / task.acceptanceCriteria.length);
	}
	if (task.evidence.length > 0) scores.push(1);
	const floor = task.status === "active" ? 1 : 0;
	if (scores.length === 0) return floor;
	const average = scores.reduce((sum, score) => sum + score, 0) / scores.length;
	return Math.min(99, Math.max(floor, Math.round(average * 99)));
}

function findDuplicateEvidence(task: Task, evidence: TaskEvidence): TaskEvidence | undefined {
	return task.evidence.find(
		(existing) =>
			existing.type === evidence.type &&
			existing.level === evidence.level &&
			existing.passed === evidence.passed &&
			existing.summary === evidence.summary &&
			referenceKey(existing.references) === referenceKey(evidence.references) &&
			referenceKey(existing.supersedes ?? []) === referenceKey(evidence.supersedes ?? []),
	);
}

function referenceKey(references: readonly string[]): string {
	return unique(references.map((reference) => reference.trim()).filter(Boolean)).sort().join("\n");
}

function validateEventEnvelope(event: TaskEvent): void {
	if (event.version !== 1) throw new TaskTransitionError(`Unsupported task event version: ${event.version}`);
	if (!event.id.trim()) throw new TaskTransitionError("Event ID is required");
	if (!event.taskId.trim()) throw new TaskTransitionError("Event taskId is required");
	if (!event.createdAt.trim()) throw new TaskTransitionError("Event createdAt is required");
}

function requireTask(state: TaskState, taskId: string): Task {
	const task = state.tasks[taskId];
	if (!task) throw new TaskTransitionError(`Task ${taskId} not found`);
	return task;
}

function requireCriterion(task: Task, criterionId: string): AcceptanceCriterion {
	const criterion = task.acceptanceCriteria.find((item) => item.id === criterionId);
	if (!criterion) throw new TaskTransitionError(`Criterion ${criterionId} not found`);
	return criterion;
}

function requireEvidence(task: Task, evidenceId: string): TaskEvidence {
	const evidence = task.evidence.find((item) => item.id === evidenceId);
	if (!evidence) throw new TaskTransitionError(`Evidence ${evidenceId} not found`);
	return evidence;
}

function requireStep(task: Task, stepId: string): TaskStep {
	const step = task.planSteps.find((item) => item.id === stepId);
	if (!step) throw new TaskTransitionError(`Plan step ${stepId} not found`);
	return step;
}

function openStep(task: Task): TaskStep | undefined {
	return task.planSteps.find((step) => step.status !== "done" && step.status !== "skipped");
}

function clampProgress(progress: number): number {
	if (!Number.isFinite(progress)) throw new TaskTransitionError("Progress must be a finite number");
	return Math.max(0, Math.min(100, Math.round(progress)));
}

function cloneState(state: TaskState): TaskState {
	return structuredClone({ ...state, events: [] });
}

function unique<T>(values: readonly T[]): T[] {
	return [...new Set(values)];
}
