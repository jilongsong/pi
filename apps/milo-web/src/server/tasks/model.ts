// What a plan turns into: tasks with ordered steps, acceptance criteria, and evidence.
//
// Ported from pi-tasks 0.3.1 (MIT, github.com/nczz/pi-tasks) and reduced to the five
// tools this host declares. The simplifications and their reasons are listed in
// README.md next to this file; the gates that decide "not done without proof" are kept.

/** Custom session entry that carries one task event. Replaying these rebuilds the state. */
export const TASK_EVENT_CUSTOM_TYPE = "milo-tasks:event";

/** Kernel-visible limits, so a rejection can name the exact bound the model exceeded. */
export const EVIDENCE_LIMITS = {
	summary: 500,
	observedOutput: 1000,
	reference: 300,
} as const;

export type TaskStatus = "pending" | "active" | "blocked" | "review" | "done" | "cancelled";

export type StepStatus = "pending" | "active" | "done" | "skipped";

export type CriterionStatus = "pending" | "satisfied" | "failed" | "skipped";

export type EvidenceType =
	| "test"
	| "command"
	| "review"
	| "file"
	| "commit"
	| "dogfood"
	| "user_acceptance"
	| "external"
	| "note";

/** Ordered from weakest to strongest; completion refuses the weakest one. */
export type VerificationLevel =
	| "not_verified"
	| "static_read"
	| "unit_test"
	| "integration_test"
	| "e2e_smoke"
	| "release_grade_e2e"
	| "pi_dogfood"
	| "external_unverified";

export type BlockerKind = "user" | "external" | "environment" | "dependency" | "ambiguity";

export type ScopeKind = "within_step" | "scope_change" | "off_plan";

export type EvidenceVerifier = "agent" | "tool" | "user" | "external";

/** Evidence quality is what makes a claim checkable later, so the gate reads these fields. */
export interface EvidenceQuality {
	source: string;
	reproducible: boolean;
	verifier: EvidenceVerifier;
	command?: string;
	artifactRefs: string[];
	observedOutput?: string;
}

export interface TaskEvidence {
	id: string;
	type: EvidenceType;
	level: VerificationLevel;
	summary: string;
	/** `"unknown"` is a first-class outcome: a run that neither passed nor failed. */
	passed: boolean | "unknown";
	references: string[];
	quality: EvidenceQuality;
	/** Failed evidence this run replaces; requires matching criterion and step links. */
	supersedes?: string[];
	createdAt: string;
}

export interface AcceptanceCriterion {
	id: string;
	text: string;
	status: CriterionStatus;
	evidenceIds: string[];
	note?: string;
}

export interface TaskStep {
	id: string;
	text: string;
	expectedOutput: string;
	status: StepStatus;
	criterionIds: string[];
	evidenceIds: string[];
	/** Always true here: a step cannot be closed without evidence. */
	evidenceRequired: boolean;
	allowedActions: string[];
	note?: string;
	startedAt?: string;
	completedAt?: string;
}

export interface TaskBlocker {
	reason: string;
	blockedBy: BlockerKind;
	neededToUnblock: string;
	since: string;
	resolvedAt?: string;
}

export interface Task {
	id: string;
	title: string;
	objective: string;
	status: TaskStatus;
	priority: "low" | "normal" | "high" | "urgent";
	/** Derived from steps and criteria; 100 only when the task is done. */
	progress: number;
	currentStep?: string;
	nextAction?: string;
	planSteps: TaskStep[];
	acceptanceCriteria: AcceptanceCriterion[];
	evidence: TaskEvidence[];
	blockers: TaskBlocker[];
	/** Scope drift and forced completion, one human-readable line each. */
	warnings: string[];
	tags: string[];
	createdAt: string;
	updatedAt: string;
	completedAt?: string;
	cancelledAt?: string;
	completionSummary?: string;
}

export interface TaskState {
	tasks: Record<string, Task>;
	activeTaskId?: string;
	events: TaskEvent[];
	lastUpdatedAt?: string;
}

export interface PlanStepInput {
	text: string;
	expectedOutput: string;
	/** Omit to inherit every task criterion. */
	criterionIds?: string[];
	evidenceRequired?: boolean;
	allowedActions?: string[];
}

export interface TaskEventBase {
	version: 1;
	id: string;
	taskId: string;
	createdAt: string;
}

export interface TaskCreatedEvent extends TaskEventBase {
	type: "task.created";
	title: string;
	objective: string;
	acceptanceCriteria: string[];
	planSteps: PlanStepInput[];
	priority?: Task["priority"];
	tags?: string[];
	activate?: boolean;
}

export interface TaskUpdatedEvent extends TaskEventBase {
	type: "task.updated";
	status?: TaskStatus;
	progress?: number;
	currentStep?: string;
	nextAction?: string;
	stepId?: string;
	stepStatus?: StepStatus;
	stepEvidenceIds?: string[];
	activity?: string;
	scope?: ScopeKind;
	scopeReason?: string;
	note?: string;
	blocker?: Omit<TaskBlocker, "since" | "resolvedAt">;
	resolveWarnings?: string[];
	reason?: string;
}

export interface EvidenceInput {
	/** Assigned by the tool before the event is written; the reducer never mints ids. */
	id: string;
	type: EvidenceType;
	level: VerificationLevel;
	summary: string;
	passed: boolean | "unknown";
	references?: string[];
	/** Omitted fields are filled from the references and the type. */
	quality?: Partial<EvidenceQuality>;
	supersedes?: string[];
}

export interface TaskEvidenceAddedEvent extends TaskEventBase {
	type: "task.evidence_added";
	evidence: EvidenceInput;
	criterionIds?: string[];
	stepIds?: string[];
	/** Required to attach evidence outside the current step lock. */
	overrideReason?: string;
}

export interface CriterionResult {
	criterionId: string;
	status: CriterionStatus;
	evidenceIds?: string[];
	note?: string;
}

export interface TaskCompletedEvent extends TaskEventBase {
	type: "task.completed";
	summary: string;
	evidenceIds: string[];
	criterionResults?: CriterionResult[];
	/** Completes with a recorded verification gap instead of refusing. */
	forceWithReason?: string;
}

export interface TaskCancelledEvent extends TaskEventBase {
	type: "task.cancelled";
	reason: string;
}

export type TaskEvent =
	| TaskCreatedEvent
	| TaskUpdatedEvent
	| TaskEvidenceAddedEvent
	| TaskCompletedEvent
	| TaskCancelledEvent;

export function createEmptyState(): TaskState {
	return { tasks: {}, events: [] };
}
