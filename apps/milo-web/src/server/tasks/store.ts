// Task state for one session: rebuilt from the branch, mutated only through events.
//
// The events live in the session as custom entries, so a resume, a branch switch or a
// compaction never loses progress: replay walks the branch in order and folds it back.

import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { createEmptyState, TASK_EVENT_CUSTOM_TYPE, type TaskEvent, type TaskState } from "./model.ts";
import { reduceTaskState, TaskTransitionError } from "./reducer.ts";

const EVENT_TYPES: ReadonlySet<string> = new Set([
	"task.created",
	"task.updated",
	"task.evidence_added",
	"task.completed",
	"task.cancelled",
]);

/** What a replay produced, and which entries it had to skip. */
export interface ReplayResult {
	readonly state: TaskState;
	readonly malformed: readonly string[];
}

export class TaskStore {
	#state: TaskState = createEmptyState();

	get state(): TaskState {
		return this.#state;
	}

	/** Rebuild from a branch: every task event entry, in order. */
	replay(entries: readonly SessionEntry[]): ReplayResult {
		let state = createEmptyState();
		const malformed: string[] = [];
		for (const entry of entries) {
			if (entry.type !== "custom" || entry.customType !== TASK_EVENT_CUSTOM_TYPE) continue;
			// A session file is a trust boundary: events were written by an older build.
			if (!isTaskEvent(entry.data)) {
				malformed.push(`entry ${entry.id} is not a task event`);
				continue;
			}
			try {
				state = reduceTaskState(state, entry.data);
			} catch (error) {
				if (!(error instanceof TaskTransitionError)) throw error;
				malformed.push(`entry ${entry.id}: ${error.message}`);
			}
		}
		this.#state = state;
		return { state, malformed };
	}

	/** Apply one event; the caller persists it so a restart can replay it. */
	append(event: TaskEvent, persist: (customType: string, data: unknown) => void): void {
		this.#state = reduceTaskState(this.#state, event);
		persist(TASK_EVENT_CUSTOM_TYPE, event);
	}

	nextTaskId(): string {
		return `T${Object.keys(this.#state.tasks).length + 1}`;
	}

	nextEventId(): string {
		return `evt${this.#state.events.length + 1}`;
	}

	nextEvidenceId(taskId: string): string {
		const task = this.#state.tasks[taskId];
		return `${taskId}-E${(task?.evidence.length ?? 0) + 1}`;
	}
}

/** Shape guard for stored entries; the tag set is the schema a session file must satisfy. */
function isTaskEvent(value: unknown): value is TaskEvent {
	if (!value || typeof value !== "object") return false;
	const record = value as { version?: unknown; type?: unknown; id?: unknown; taskId?: unknown; createdAt?: unknown };
	return (
		record.version === 1 &&
		typeof record.type === "string" &&
		EVENT_TYPES.has(record.type) &&
		typeof record.id === "string" &&
		typeof record.taskId === "string" &&
		typeof record.createdAt === "string"
	);
}
