// The task as the page reads it: one projection, no events.

import type { UiTask } from "../../contract/events.ts";
import type { Task, TaskState } from "./model.ts";

/** Longest evidence summary that crosses the wire; the transcript already holds the full text. */
const MAX_EVIDENCE_SUMMARY = 180;
/** Newest evidence is what a person checks; older rows would only grow every snapshot. */
const MAX_EVIDENCE_ROWS = 20;

/** The task to show: the active one, else the most recently created. */
function pickTask(state: TaskState): Task | undefined {
	if (state.activeTaskId) {
		const active = state.tasks[state.activeTaskId];
		if (active) return active;
	}
	return Object.values(state.tasks).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)).at(-1);
}

export function projectTask(state: TaskState): UiTask | null {
	const task = pickTask(state);
	if (!task) return null;
	const evidence = task.evidence.slice(-MAX_EVIDENCE_ROWS);
	return {
		id: task.id,
		title: task.title,
		objective: task.objective,
		status: task.status,
		progress: task.progress,
		...(task.currentStep ? { currentStep: task.currentStep } : {}),
		...(task.nextAction ? { nextAction: task.nextAction } : {}),
		steps: task.planSteps.map((step) => ({
			id: step.id,
			text: step.text,
			status: step.status,
			expectedOutput: step.expectedOutput,
			evidenceCount: step.evidenceIds.length,
		})),
		criteria: task.acceptanceCriteria.map((criterion) => ({
			id: criterion.id,
			text: criterion.text,
			status: criterion.status,
		})),
		evidence: evidence.map((item) => ({
			id: item.id,
			type: item.type,
			level: item.level,
			summary:
				item.summary.length > MAX_EVIDENCE_SUMMARY ? `${item.summary.slice(0, MAX_EVIDENCE_SUMMARY)}…` : item.summary,
			passed: item.passed,
		})),
		blockers: task.blockers
			.filter((blocker) => !blocker.resolvedAt)
			.map((blocker) => ({
				reason: blocker.reason,
				blockedBy: blocker.blockedBy,
				neededToUnblock: blocker.neededToUnblock,
			})),
		warnings: task.warnings,
		...(task.completionSummary ? { completionSummary: task.completionSummary } : {}),
	};
}
