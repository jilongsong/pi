// Data wiring only: session list, one SSE per session, one global stream for the
// sidebar. The page itself is Workspace, so the mock harness can render the same
// layout offline.
import { useCallback, useEffect, useRef } from "react";
import type { HostEvent } from "../contract/api.ts";
import type { SessionSnapshot } from "../contract/api.ts";
import type { UiEnvelope, UiEvent } from "../contract/events.ts";
import {
	createSession,
	fetchModels,
	fetchProjects,
	fetchSessions,
	fetchSnapshot,
	openSession,
} from "./api.ts";
import { Workspace } from "./components/Workspace.tsx";
import { describeFailure, isMissingSession } from "./lib/failure.ts";
import { useStore } from "./store.ts";

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => {
		window.setTimeout(resolve, ms);
	});
}

export function App() {
	const sessionId = useStore((state) => state.sessionId);
	const load = useStore((state) => state.load);
	const apply = useStore((state) => state.apply);
	const setError = useStore((state) => state.setError);
	const setConnection = useStore((state) => state.setConnection);
	const setModels = useStore((state) => state.setModels);
	const setSessions = useStore((state) => state.setSessions);
	const setProjects = useStore((state) => state.setProjects);
	const setCurrentId = useStore((state) => state.setCurrentId);
	const bumpAutomations = useStore((state) => state.bumpAutomations);
	const bumpMcp = useStore((state) => state.bumpMcp);
	const bumpWorkbench = useStore((state) => state.bumpWorkbench);

	const bootstrapNonce = useStore((state) => state.bootstrapNonce);
	const streamNonce = useStore((state) => state.streamNonce);

	const currentId = useRef<string | null>(null);
	currentId.current = sessionId || null;
	const listTimer = useRef<number | null>(null);

	const refreshList = useCallback(async (): Promise<string | null> => {
		const [list, projects] = await Promise.all([fetchSessions(), fetchProjects()]);
		setSessions(list.sessions);
		setProjects(projects);
		return list.currentId;
	}, [setSessions, setProjects]);

	const openMostRecent = useCallback(async (): Promise<void> => {
		const [list, projects] = await Promise.all([fetchSessions(), fetchProjects()]);
		setSessions(list.sessions);
		setProjects(projects);
		const target = list.currentId ?? list.sessions[0]?.id;
		if (target) {
			const snapshot = await openSession(target);
			load(snapshot);
			setCurrentId(snapshot.id);
			return;
		}
		const created = await createSession();
		load(created);
		setCurrentId(created.id);
	}, [load, setCurrentId, setSessions, setProjects]);

	const refreshCurrent = useCallback(async (): Promise<void> => {
		const id = currentId.current;
		if (!id) return;
		const snapshot = await fetchSnapshot(id);
		load(snapshot);
	}, [load]);

	// One failure path for everything that loads session content. A session the
	// server no longer knows cannot be recovered by retrying it; the most recent
	// one is the only screen that still makes sense.
	const recover = useCallback(
		(cause: unknown): void => {
			if (isMissingSession(cause)) {
				void openMostRecent().catch((next: unknown) => setError(next));
				return;
			}
			setError(cause);
		},
		[openMostRecent, setError],
	);

	const bootstrap = useCallback(async (): Promise<void> => {
		const [list, projects] = await Promise.all([fetchSessions(), fetchProjects()]);
		setSessions(list.sessions);
		setProjects(projects);
		const target = list.currentId ?? list.sessions[0]?.id;
		if (target) {
			const snapshot = await openSession(target);
			load(snapshot);
			setCurrentId(snapshot.id);
			setError(null);
			return;
		}
		const created = await createSession();
		load(created);
		setCurrentId(created.id);
		setError(null);
	}, [load, setCurrentId, setError, setSessions, setProjects]);

	// First paint: list, then the last session or a new one. The session stream
	// below also sends a snapshot; this covers a stream that never connects.
	// A backend that is starting or restarting answers 502/503 for a few seconds,
	// so the first attempt retries quietly before it is allowed to reach the page.
	useEffect(() => {
		let cancelled = false;
		void (async () => {
			for (let attempt = 0; !cancelled; attempt += 1) {
				try {
					await bootstrap();
					return;
				} catch (cause) {
					if (cancelled) return;
					const failure = describeFailure(cause);
					if (attempt < 5 && failure.retryable) {
						await wait(600 + attempt * 600);
						continue;
					}
					setError(cause);
					return;
				}
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [bootstrap, bootstrapNonce, setError]);

	// One stream for the selected session. EventSource reconnects with the last
	// event id automatically; the server sends a full snapshot on every connect.
	useEffect(() => {
		if (!sessionId) return;
		setConnection("connecting");
		const source = new EventSource(`/api/v1/sessions/${encodeURIComponent(sessionId)}/events`);
		source.addEventListener("snapshot", (event) => {
			const snapshot = JSON.parse((event as MessageEvent<string>).data) as SessionSnapshot;
			if (snapshot.id !== sessionId) return;
			load(snapshot);
			setConnection("open");
			setError(null);
		});
		// Deltas arrive faster than the screen paints. Buffer them and flush once
		// per frame, merging runs for the same block, so a paint parses the prose
		// once instead of once per token. Every other event applies immediately.
		type PendingDelta = { event: Extract<UiEvent, { kind: "delta" }>; seq: number };
		let pending: PendingDelta[] = [];
		let frame = 0;
		const flush = (): void => {
			frame = 0;
			const batch = pending;
			pending = [];
			for (let index = 0; index < batch.length; index += 1) {
				const first = batch[index];
				if (!first) continue;
				let merged = first.event;
				let seq = first.seq;
				while (index + 1 < batch.length) {
					const next = batch[index + 1];
					if (
						!next ||
						next.event.messageId !== merged.messageId ||
						next.event.contentIndex !== merged.contentIndex ||
						next.event.channel !== merged.channel
					) {
						break;
					}
					merged = { ...merged, delta: merged.delta + next.event.delta };
					seq = next.seq;
					index += 1;
				}
				apply(merged, seq);
			}
		};

		source.addEventListener("ui", (event) => {
			const payload = JSON.parse((event as MessageEvent<string>).data) as UiEnvelope;
			if (payload.sessionId !== sessionId) return;
			if (payload.event.kind === "delta") {
				pending.push({ event: payload.event, seq: payload.seq });
				if (!frame) frame = requestAnimationFrame(flush);
				return;
			}
			if (payload.event.kind === "reset") {
				pending = [];
				if (frame) cancelAnimationFrame(frame);
				frame = 0;
				void refreshCurrent().catch(recover);
				void refreshList().catch(() => undefined);
				return;
			}
			if (pending.length > 0) {
				if (frame) cancelAnimationFrame(frame);
				flush();
			}
			apply(payload.event, payload.seq);
		});
		source.onopen = () => setConnection("open");
		// EventSource retries by itself, so an error is usually "reconnecting".
		// A session that was deleted never answers; one probe tells the two apart.
		let probe: number | null = null;
		source.onerror = () => {
			setConnection("connecting");
			if (probe !== null) return;
			probe = window.setTimeout(() => {
				probe = null;
				void fetchSnapshot(sessionId).catch(recover);
			}, 2000);
		};

		void fetchModels(sessionId)
			.then((response) => {
				if (useStore.getState().sessionId === sessionId) setModels(response);
			})
			.catch((cause: unknown) => {
				if (isMissingSession(cause)) recover(cause);
			});

		return () => {
			source.close();
			if (frame) cancelAnimationFrame(frame);
			if (probe !== null) window.clearTimeout(probe);
		};
	}, [
		apply,
		load,
		recover,
		refreshCurrent,
		refreshList,
		sessionId,
		setConnection,
		setError,
		setModels,
		streamNonce,
	]);

	// Sidebar and run badges. A deleted current session is replaced by the most
	// recent remaining one, or by a fresh session when none is left.
	useEffect(() => {
		const source = new EventSource("/api/v1/events");
		source.addEventListener("host", (event) => {
			const payload = JSON.parse((event as MessageEvent<string>).data) as HostEvent;
			if (payload.kind === "automation_changed") {
				bumpAutomations();
				bumpWorkbench();
				return;
			}
			if (payload.kind === "mcp_changed") {
				bumpMcp();
				return;
			}
			if (payload.kind === "pending_input_changed" || payload.kind === "workbench_changed") {
				bumpWorkbench();
				return;
			}
			if (payload.kind === "session_deleted" && payload.id === currentId.current) {
				void openMostRecent().catch((cause: unknown) => setError(cause));
				return;
			}
			if (payload.kind === "sessions_changed" || payload.kind === "session_status") bumpWorkbench();
			if (listTimer.current !== null) window.clearTimeout(listTimer.current);
			listTimer.current = window.setTimeout(() => {
				void refreshList().catch(() => undefined);
			}, 120);
		});
		source.onerror = () => undefined;
		return () => {
			source.close();
			if (listTimer.current !== null) window.clearTimeout(listTimer.current);
		};
	}, [bumpAutomations, bumpWorkbench, openMostRecent, refreshList, setError]);

	return <Workspace />;
}
