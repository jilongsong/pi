// The task extension for one session: replay state, register the five tools, publish to the page.
//
// The tools persist every mutation as a custom session entry, so a resume, a branch
// switch or a compaction rebuilds the same task by replaying the branch.

import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import type { UiTask } from "../../contract/events.ts";
import { projectTask } from "./project.ts";
import { TaskStore } from "./store.ts";
import { registerTaskTools } from "./tools.ts";

/**
 * What the page reads. The extension writes, the hosted session subscribes: one
 * projection per change, so a page reload and a live update show the same task.
 */
export class TaskView {
	#task: UiTask | null = null;
	#onChange: (() => void) | undefined;

	get task(): UiTask | null {
		return this.#task;
	}

	/** Bound by the hosted session; called whenever the task changes. */
	watch(onChange: () => void): void {
		this.#onChange = onChange;
	}

	publish(task: UiTask | null): void {
		this.#task = task;
		this.#onChange?.();
	}
}

/** Register the task tools and keep the view in sync with the session's branch. */
export function createTasksExtension(view: TaskView): InlineExtension {
	return {
		name: "tasks",
		factory(pi: ExtensionAPI) {
			const store = new TaskStore();
			const publish = () => view.publish(projectTask(store.state));
			const replay = (context: { sessionManager: { getBranch(): Parameters<TaskStore["replay"]>[0] } }) => {
				const { malformed } = store.replay(context.sessionManager.getBranch());
				publish();
				return malformed.length;
			};

			pi.on("session_start", (_event, ctx) => {
				const malformed = replay(ctx);
				if (malformed > 0) ctx.ui.notify(`有 ${malformed} 条任务记录无法读取，已跳过`, "warning");
			});
			pi.on("session_tree", (_event, ctx) => {
				replay(ctx);
			});

			registerTaskTools(pi, {
				store,
				persist: (customType, data) => pi.appendEntry(customType, data),
				changed: publish,
			});
		},
	};
}
