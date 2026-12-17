// The workbench board, kept fresh by the global stream.
//
// One request per version bump, no polling: the server broadcasts on every
// approval, session change and automation change, and this hook re-reads the
// board only then. Answered rows leave immediately and the refetch that follows
// is authoritative — when the server refuses (an approval that already expired),
// the row comes back rather than the page lying about it.
import { useCallback, useEffect, useState } from "react";
import type { WorkbenchBoard, WorkbenchInputDecision } from "../../contract/workbench.ts";
import { decideWorkbenchInput, fetchWorkbenchBoard } from "../api.ts";
import { useStore } from "../store.ts";
import { describeFailure } from "./failure.ts";

export type WorkbenchState = {
	/** Null until the first response; the page shows the skeleton until then. */
	board: WorkbenchBoard | null;
	/** One sentence for the page, or null while the board loaded. */
	error: string | null;
	/** Answer one request; the optimistic drop is undone by the refetch on failure. */
	decide: (id: string, decision: WorkbenchInputDecision["decision"]) => Promise<void>;
};

export function useWorkbench(): WorkbenchState {
	const version = useStore((state) => state.workbenchVersion);
	const [board, setBoard] = useState<WorkbenchBoard | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		void (async () => {
			try {
				const next = await fetchWorkbenchBoard();
				if (cancelled) return;
				setBoard(next);
				setError(null);
			} catch (cause) {
				if (cancelled) return;
				// Keep the last board: a backend restart must not blank the page.
				setError(describeFailure(cause).title);
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [version]);

	const decide = useCallback(async (id: string, decision: WorkbenchInputDecision["decision"]): Promise<void> => {
		setBoard((current) =>
			current
				? {
						...current,
						inputs: current.inputs.filter((input) => input.id !== id),
						counts: { ...current.counts, waiting: Math.max(0, current.counts.waiting - 1) },
					}
				: current,
		);
		try {
			await decideWorkbenchInput(id, decision);
		} finally {
			// Either way the server's board is the truth from here on.
			useStore.getState().bumpWorkbench();
		}
	}, []);

	return { board, error, decide };
}
