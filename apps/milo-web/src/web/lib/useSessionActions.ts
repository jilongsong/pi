// Session lifecycle shared by the rail and the session bar: one request, one
// snapshot load, one list refresh, one busy flag.
import { useCallback, useState } from "react";
import type { SessionSnapshot } from "../../contract/api.ts";
import {
	createSession,
	deleteSession,
	exportUrl,
	fetchProjects,
	fetchSessions,
	forkSession,
	openSession,
	renameSession,
} from "../api.ts";
import { useStore } from "../store.ts";

export function useSessionActions() {
	const load = useStore((state) => state.load);
	const setView = useStore((state) => state.setView);
	const setSessions = useStore((state) => state.setSessions);
	const setProjects = useStore((state) => state.setProjects);
	const setCurrentId = useStore((state) => state.setCurrentId);
	const setError = useStore((state) => state.setError);
	const [busy, setBusy] = useState(false);

	const run = useCallback(
		async (action: () => Promise<SessionSnapshot | null>): Promise<void> => {
			if (busy) return;
			setBusy(true);
			try {
				const snapshot = await action();
				if (snapshot) {
					load(snapshot);
					setCurrentId(snapshot.id);
					// Any session the user asked for owns the island, even when the
					// automations view was on screen.
					setView("thread");
				}
				const [list, projects] = await Promise.all([fetchSessions(), fetchProjects()]);
				setSessions(list.sessions);
				setProjects(projects);
				setError(null);
			} catch (cause) {
				setError(cause instanceof Error ? cause.message : String(cause));
			} finally {
				setBusy(false);
			}
		},
		[busy, load, setCurrentId, setView, setSessions, setProjects, setError],
	);

	const create = useCallback((projectPath?: string) => run(() => createSession(projectPath)), [run]);
	const open = useCallback((id: string) => run(() => openSession(id)), [run]);

	const remove = useCallback(
		async (id: string): Promise<void> => {
			if (busy) return;
			setBusy(true);
			try {
				await deleteSession(id);
				const [list, projects] = await Promise.all([fetchSessions(), fetchProjects()]);
				setSessions(list.sessions);
				setProjects(projects);
				setError(null);
			} catch (cause) {
				setError(cause instanceof Error ? cause.message : String(cause));
			} finally {
				setBusy(false);
			}
		},
		[busy, setSessions, setProjects, setError],
	);

	const rename = useCallback(
		async (id: string, name: string): Promise<void> => {
			if (busy) return;
			setBusy(true);
			try {
				await renameSession(id, name);
				const [list, projects] = await Promise.all([fetchSessions(), fetchProjects()]);
				setSessions(list.sessions);
				setProjects(projects);
				setError(null);
			} catch (cause) {
				setError(cause instanceof Error ? cause.message : String(cause));
			} finally {
				setBusy(false);
			}
		},
		[busy, setSessions, setProjects, setError],
	);

	const fork = useCallback(
		(id: string, entryId: string, position: "before" | "at" = "before") =>
			run(() => forkSession(id, entryId, position)),
		[run],
	);

	const download = useCallback((id: string, format: "html" | "jsonl"): void => {
		window.open(exportUrl(id, format), "_blank", "noopener,noreferrer");
	}, []);

	return { busy, create, open, remove, rename, fork, download };
}
