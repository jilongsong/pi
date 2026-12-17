// Which turns a conversation mounts at once. A session that ran for days is
// mostly history, and each turn brings Markdown, tool rows and diffs with it;
// mounting all of them is what makes switching back feel slow. This keeps the
// recent turns and hands the rest out in pages. Nothing is dropped from the
// session, only from the DOM.

/** Turns mounted on open. */
export const INITIAL_TURNS = 40;
/** Turns added per "show earlier" click. */
export const TURNS_PER_PAGE = 40;

export type ThreadWindow<T> = {
	/** The turns to render, newest last. */
	visible: readonly T[];
	/** How many older turns are not mounted; 0 means the whole thread is shown. */
	hidden: number;
};

export function threadWindow<T>(turns: readonly T[], revealed: number): ThreadWindow<T> {
	const size = INITIAL_TURNS + Math.max(0, revealed);
	const start = Math.max(0, turns.length - size);
	return { visible: start === 0 ? turns : turns.slice(start), hidden: start };
}
