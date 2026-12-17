// The page's state. Messages live outside React's own state so a streaming
// delta replaces one message, not the whole tree. A snapshot is authoritative:
// `load()` can rebuild every field, including tool rows and queued messages.
import { create } from "zustand";
import type { UiArtifact } from "../contract/artifacts.ts";
import type {
	ModelsResponse,
	ModelSummary,
	Project,
	ProjectsResponse,
	ProviderStatus,
	SessionSnapshot,
	SessionSummary,
	UnregisteredProject,
	Usage,
} from "../contract/api.ts";
import type {
	ContextUsage,
	UiApproval,
	UiBlock,
	UiCompaction,
	UiEvent,
	UiMessage,
	UiRetry,
	UiTask,
	UiTool,
} from "../contract/events.ts";
import { describeFailure, describeRuntimeFailure, type Failure } from "./lib/failure.ts";
import { allowedProviderIds } from "./lib/provider-allowlist.ts";

const MAX_TOOL_OUTPUT = 12_000;
const MAX_TOOL_ROWS = 500;

type RunState = { startedAt?: number; currentMessageId?: string };

type State = {
	messages: UiMessage[];
	tools: Record<string, UiTool>;
	queue: { steering: string[]; followUp: string[] };
	/** Documents the agent registered, keyed by the tool call that registered them. */
	artifacts: Record<string, UiArtifact>;
	/** The document the panel shows; null while the panel is empty. */
	previewId: string | null;
	/** Bumped by every "open this document" click, so re-opening a closed pane works. */
	artifactNonce: number;
	retry: UiRetry | null;
	compaction: UiCompaction | null;
	approvals: UiApproval[];
	usage: Usage | undefined;
	contextUsage: ContextUsage | null;
	/** The task contract this session is executing, if any. */
	task: UiTask | null;
	run: RunState;
	isStreaming: boolean;
	model: string;
	modelProvider: string | undefined;
	/** Everything the kernel can run; empty until the first /models fetch lands. */
	models: ModelSummary[];
	/** One row per provider that contributes models, with its credential state. */
	providers: ProviderStatus[];
	/** Sidebar rows: hosted and saved sessions, newest first. */
	sessions: SessionSummary[];
	/** Registered directories, in the order the rail renders them. */
	projects: Project[];
	/** Directories found on disk but not added to the rail yet. */
	unregistered: UnregisteredProject[];
	/** Where a new session goes when no project is named. */
	defaultPath: string | null;
	sessionId: string;
	sessionName: string | undefined;
	thinkingLevel: string;
	availableThinkingLevels: string[];
	cwd: string;
	seq: number;
	persisted: boolean;
	projectTrusted: boolean;
	trustRequired: boolean;
	/** True when this workspace skips every tool approval. */
	fullAccess: boolean;
	/** Connection state of the session stream; the UI keeps the last snapshot on error. */
	connection: "connecting" | "open" | "closed";
	/** The last failure, already classified for a person; null when the page is healthy. */
	error: Failure | null;
	/** Bumped by "retry" while no session exists yet: the bootstrap effect runs again. */
	bootstrapNonce: number;
	/** Bumped by "retry" with a session open: the stream and its snapshot start over. */
	streamNonce: number;
	/**
	 * Transient messages extensions reported through `ctx.ui.notify` (an MCP server
	 * that failed to connect, a sign-in that expired). Not part of the transcript.
	 */
	notices: Notice[];
	/** Bumped by the global stream whenever an automation or its runs changed. */
	automationVersion: number;
	/** Bumped when an MCP server changed, including a sign-in that finished in the background. */
	mcpVersion: number;
	/** Bumped when a project, an approval or an automation changed: the board refetches. */
	workbenchVersion: number;
	/**
	 * What the island shows. It lives here rather than in `Workspace` because the
	 * rail and the session bar can both leave these views, and a local state would
	 * leave the page stuck on one.
	 */
	view: "thread" | "workbench" | "automations" | "library";
	/** Composer text. Lives here so the empty state can prefill it. */
	draft: string;
	/** While streaming, whether the next send steers the run or waits for it. */
	steerMode: boolean;
	setDraft(text: string): void;
	setSteerMode(value: boolean): void;
	/** Open one document in the panel; the workspace widens the panel for it. */
	openArtifact(toolCallId: string): void;
	/** Close the document but keep the panel; the pane falls back to empty. */
	closeArtifact(): void;
	load(snapshot: SessionSnapshot): void;
	/** Apply a snapshot only when it still belongs to the page's session. */
	loadCurrent(snapshot: SessionSnapshot): void;
	apply(event: UiEvent, seq?: number): void;
	/** Accepts anything that was thrown; null clears the notice. */
	setError(cause: unknown): void;
	/** Re-run the first-load flow (list, then the last session or a new one). */
	retryBootstrap(): void;
	/** Reopen the session stream and refetch the snapshot. */
	reconnect(): void;
	pushNotice(notice: Omit<Notice, "id">): void;
	dismissNotice(id: number): void;
	setConnection(state: State["connection"]): void;
	setModels(response: ModelsResponse): void;
	setSessions(sessions: SessionSummary[]): void;
	setProjects(response: ProjectsResponse): void;
	setCurrentId(id: string): void;
	setView(view: State["view"]): void;
	setCurrentModel(model: ModelSummary): void;
	bumpAutomations(): void;
	bumpMcp(): void;
	bumpWorkbench(): void;
};

/** A notice an extension asked the page to show; `id` keeps React keys and dismissal unique. */
export type Notice = { id: number; level: "info" | "warning" | "error"; message: string };

let noticeId = 0;

function withDelta(message: UiMessage, event: Extract<UiEvent, { kind: "delta" }>): UiMessage {
	const blocks = [...message.blocks];
	const existing = blocks[event.contentIndex];
	const block: UiBlock =
		event.channel === "text"
			? { type: "text", text: (existing?.type === "text" ? existing.text : "") + event.delta }
			: { type: "thinking", text: (existing?.type === "thinking" ? existing.text : "") + event.delta };
	blocks[event.contentIndex] = block;
	return { ...message, blocks };
}

function applyOutput(tool: UiTool, text: string, mode: "replace" | "append"): UiTool {
	const next = mode === "append" ? `${tool.output ?? ""}${text}` : text;
	return { ...tool, output: next.length > MAX_TOOL_OUTPUT ? `…${next.slice(-MAX_TOOL_OUTPUT)}` : next };
}

export const useStore = create<State>((set, get) => ({
	messages: [],
	tools: {},
	queue: { steering: [], followUp: [] },
	artifacts: {},
	previewId: null,
	artifactNonce: 0,
	retry: null,
	compaction: null,
	approvals: [],
	usage: undefined,
	contextUsage: null,
	task: null,
	run: {},
	isStreaming: false,
	model: "",
	modelProvider: undefined,
	models: [],
	providers: [],
	sessions: [],
	projects: [],
	unregistered: [],
	defaultPath: null,
	sessionId: "",
	sessionName: undefined,
	thinkingLevel: "off",
	availableThinkingLevels: [],
	cwd: "",
	seq: 0,
	persisted: false,
	projectTrusted: true,
	trustRequired: false,
	fullAccess: false,
	connection: "connecting",
	error: null,
	bootstrapNonce: 0,
	streamNonce: 0,
	notices: [],
	automationVersion: 0,
	mcpVersion: 0,
	workbenchVersion: 0,
	view: "thread",
	draft: "",
	steerMode: false,

	setDraft(text) {
		set({ draft: text });
	},

	setSteerMode(value) {
		set({ steerMode: value });
	},

	openArtifact(toolCallId) {
		// The nonce is what makes "open the card that is already open" a request
		// again after the pane was collapsed, without dropping the document.
		set((state) => ({ previewId: toolCallId, artifactNonce: state.artifactNonce + 1 }));
	},

	closeArtifact() {
		set({ previewId: null });
	},

	load(snapshot) {
		const current = get();
		// A snapshot for the same session is a full state replacement, but it must
		// not undo live events that arrived after it was taken. A different session
		// always wins: its sequence starts at zero.
		if (current.sessionId === snapshot.id && snapshot.seq < current.seq) return;
		const tools: Record<string, UiTool> = {};
		for (const tool of snapshot.tools) tools[tool.toolCallId] = tool;
		const artifacts: Record<string, UiArtifact> = {};
		for (const artifact of snapshot.artifacts) artifacts[artifact.toolCallId] = artifact;
		set({
			messages: snapshot.messages,
			tools,
			artifacts,
			// A reloaded snapshot may no longer hold the document that was open.
			previewId: current.previewId && artifacts[current.previewId] ? current.previewId : null,
			queue: snapshot.queue,
			retry: snapshot.retry,
			compaction: snapshot.compaction,
			approvals: snapshot.approvals,
			usage: snapshot.usage,
			contextUsage: snapshot.contextUsage,
			task: snapshot.task,
			run: snapshot.run,
			isStreaming: snapshot.isStreaming,
			model: snapshot.model,
			modelProvider: snapshot.modelProvider,
			sessionId: snapshot.id,
			sessionName: snapshot.name,
			thinkingLevel: snapshot.thinkingLevel,
			availableThinkingLevels: snapshot.availableThinkingLevels,
			cwd: snapshot.cwd,
			seq: snapshot.seq,
			persisted: snapshot.persisted,
			projectTrusted: snapshot.projectTrusted,
			trustRequired: snapshot.trustRequired,
			fullAccess: snapshot.fullAccess,
		});
	},

	loadCurrent(snapshot) {
		if (get().sessionId === snapshot.id) get().load(snapshot);
	},

	setError(cause) {
		set({ error: cause === null || cause === undefined ? null : describeFailure(cause) });
	},

	retryBootstrap() {
		set((state) => ({ bootstrapNonce: state.bootstrapNonce + 1, error: null }));
	},

	reconnect() {
		set((state) => ({
			streamNonce: state.streamNonce + 1,
			connection: "connecting",
			error: null,
		}));
	},

	pushNotice(notice) {
		// Three is what fits above the composer without pushing it around.
		set((state) => ({ notices: [...state.notices, { ...notice, id: noticeId++ }].slice(-3) }));
	},

	dismissNotice(id) {
		set((state) => ({ notices: state.notices.filter((notice) => notice.id !== id) }));
	},

	setConnection(state) {
		set({ connection: state });
	},

	setModels(response) {
		// The page only surfaces allowlisted builtins and providers defined in
		// models.json; everything else in the kernel catalog stays out of the store so
		// no view can render it.
		const allowed = allowedProviderIds(response.providers);
		set({
			models: response.models.filter((model) => allowed.has(model.provider)),
			providers: response.providers.filter((entry) => allowed.has(entry.id)),
			...(response.current && allowed.has(response.current.provider)
				? { model: response.current.id, modelProvider: response.current.provider }
				: {}),
		});
	},

	setSessions(sessions) {
		// A list refresh must not switch the page's session: the host's `currentId`
		// is shared, and another tab may have opened something else. Only explicit
		// create/open actions change `sessionId`.
		set({ sessions });
	},

	setProjects(response) {
		set({
			projects: response.projects,
			unregistered: response.unregistered,
			defaultPath: response.defaultPath,
		});
	},

	setCurrentId(id) {
		set({ sessionId: id });
	},

	setView(view) {
		set({ view });
	},

	setCurrentModel(model) {
		set({ model: model.id, modelProvider: model.provider });
	},

	bumpAutomations() {
		set((state) => ({ automationVersion: state.automationVersion + 1 }));
	},

	bumpMcp() {
		set((state) => ({ mcpVersion: state.mcpVersion + 1 }));
	},

	bumpWorkbench() {
		set((state) => ({ workbenchVersion: state.workbenchVersion + 1 }));
	},

	apply(event, seq = 0) {
		// A notice is a message, not state: it carries no sequence of its own to be
		// out of order with, and a reload often delivers it behind the snapshot that
		// follows it. Dropping it would lose the only report of a failed server.
		if (event.kind === "notice") {
			get().pushNotice({ level: event.level, message: event.message });
			return;
		}
		const current = get();
		if (seq > 0 && seq <= current.seq) return;
		if (seq > 0) set({ seq });
		switch (event.kind) {
			case "message":
				set((state) => ({ messages: [...state.messages, event.message] }));
				return;
			case "delta":
				set((state) => ({
					messages: state.messages.map((message) =>
						message.id === event.messageId ? withDelta(message, event) : message,
					),
				}));
				return;
			case "message_end":
				set((state) => ({
					messages: state.messages.some((message) => message.id === event.message.id)
						? state.messages.map((message) =>
								message.id === event.message.id ? event.message : message,
							)
						: [...state.messages, event.message],
				}));
				return;
			case "artifact":
				set((state) => ({ artifacts: { ...state.artifacts, [event.artifact.toolCallId]: event.artifact } }));
				return;
			case "tool_start":
				set((state) => {
					const tools: Record<string, UiTool> = {
						...state.tools,
						[event.toolCallId]: {
							toolCallId: event.toolCallId,
							toolName: event.toolName,
							state: "running",
							startedAt: Date.now(),
						},
					};
					const keys = Object.keys(tools);
					if (keys.length > MAX_TOOL_ROWS) {
						for (const key of keys.slice(0, keys.length - MAX_TOOL_ROWS)) delete tools[key];
					}
					return { tools };
				});
				return;
			case "tool_update":
				set((state) => {
					const tool = state.tools[event.toolCallId];
					if (!tool) return {};
					return { tools: { ...state.tools, [event.toolCallId]: applyOutput(tool, event.text, event.mode) } };
				});
				return;
			case "tool_end":
				set((state) => {
					const existing = state.tools[event.toolCallId];
					return {
						tools: {
							...state.tools,
							[event.toolCallId]: {
								toolCallId: event.toolCallId,
								toolName: event.toolName,
								state: event.isError ? "error" : "ok",
								startedAt: existing?.startedAt ?? Date.now(),
								...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }),
								...(event.summary ? { summary: event.summary } : {}),
								...(event.patch ? { patch: event.patch } : {}),
								...(existing?.output ? { output: existing.output } : {}),
							},
						},
					};
				});
				return;
			case "status":
				set((state) => ({
					isStreaming: event.isStreaming,
					run: event.isStreaming
						? { startedAt: event.startedAt ?? state.run.startedAt }
						: {},
				}));
				return;
			case "queue":
				set({ queue: { steering: event.steering, followUp: event.followUp } });
				return;
			case "retry":
				set({ retry: event.retry });
				return;
			case "compaction":
				set({ compaction: event.compaction });
				return;
			case "model":
				set({ model: event.model, modelProvider: event.provider });
				return;
			case "thinking":
				set({ thinkingLevel: event.level, availableThinkingLevels: event.available });
				return;
			case "session":
				set({ sessionName: event.name });
				return;
			case "usage":
				set({ usage: event.usage, contextUsage: event.contextUsage });
				return;
			case "approval":
				set((state) => ({
					approvals: state.approvals.some((approval) => approval.id === event.approval.id)
						? state.approvals
						: [...state.approvals, event.approval],
				}));
				return;
			case "approval_resolved":
				set((state) => ({ approvals: state.approvals.filter((approval) => approval.id !== event.id) }));
				return;
			case "tasks":
				set({ task: event.task });
				return;
			case "full_access":
				set({ fullAccess: event.enabled });
				return;
			case "error":
				set({ error: describeRuntimeFailure(event.message) });
				return;
			default:
				return;
		}
	},
}));
