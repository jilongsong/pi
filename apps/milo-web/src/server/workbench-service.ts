// Assembles the workbench board from the host and the automation store.
//
// The only decision here is which sessions are worth a task replay: the newest
// two per project. Replaying every session file would read the whole store on a
// page load, and an old plan is not what "where does this project stand" means.
import type { AutomationStore } from "./automation-store.ts";
import type { WorkbenchStore } from "./workbench-store.ts";
import type { UiTask } from "../contract/events.ts";
import type { WorkbenchBoard, WorkbenchCard } from "../contract/workbench.ts";
import type { SessionHost } from "./session-host.ts";
import { buildBoard } from "./workbench-board.ts";

/** Newest sessions per project that may carry the project's task contract. */
const TASK_SESSIONS_PER_PROJECT = 2;

export type WorkbenchDeps = {
	host: SessionHost;
	store: AutomationStore;
	/** Written project cards; the derived facts above never overwrite them. */
	cards: WorkbenchStore;
	now?: () => number;
};

export class WorkbenchService {
	readonly #host: SessionHost;
	readonly #store: AutomationStore;
	readonly #cards: WorkbenchStore;
	readonly #now: () => number;

	constructor(deps: WorkbenchDeps) {
		this.#host = deps.host;
		this.#store = deps.store;
		this.#cards = deps.cards;
		this.#now = deps.now ?? Date.now;
	}

	/** Write one project card; the route checks the path against the registry. */
	card(path: string, card: Omit<WorkbenchCard, "updatedAt">): void {
		this.#cards.save(path, card);
	}

	async board(): Promise<WorkbenchBoard> {
		const [projects, sessions] = await Promise.all([this.#host.projects(), this.#host.list()]);
		const tasks = new Map<string, UiTask | null>();
		for (const id of taskCandidates(sessions.sessions)) {
			tasks.set(id, await this.#host.taskOf(id));
		}
		return buildBoard({
			now: this.#now(),
			projects: projects.projects,
			sessions: sessions.sessions,
			tasks,
			automations: this.#store.list(),
			inputs: this.#host.pendingInputs(),
			cards: this.#cards.cards(),
		});
	}
}

/** The first few sessions of each project, newest first; the list is already sorted. */
function taskCandidates(sessions: readonly { id: string; projectPath: string }[]): string[] {
	const seen = new Map<string, number>();
	const ids: string[] = [];
	for (const session of sessions) {
		const count = seen.get(session.projectPath) ?? 0;
		if (count >= TASK_SESSIONS_PER_PROJECT) continue;
		seen.set(session.projectPath, count + 1);
		ids.push(session.id);
	}
	return ids;
}
