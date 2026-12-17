// Hosts every session the page can open in this process.
//
// The kernel's AgentSessionRuntime replaces one session at a time and aborts
// the old one on switch. A desktop client needs the opposite: opening another
// session must not kill a running turn, and a refresh must be able to rebuild
// the view from one snapshot. This file keeps one runtime per session, projects
// its events into a snapshot-able view state, and owns the approval broker.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
	type AgentSession,
	type AgentSessionEvent,
	AgentSessionRuntime,
	type CreateAgentSessionRuntimeFactory,
	createAgentSessionFromServices,
	createAgentSessionRuntime,
	createAgentSessionServices,
	createHeadlessUIContext,
	getAgentDir,
	ModelRuntime,
	ProjectTrustStore,
	type LoadExtensionsResult,
	type ResourceDiagnostic,
	type Skill,
	type SessionEntry,
	SessionManager,
	type SessionInfo,
	type SessionTreeNode,
} from "@earendil-works/pi-coding-agent";
import type { BrowserContextPayload } from "agent-browser";
import type {
	CreateProviderRequest,
	HostEvent,
	ModelEdit,
	ModelProviderPatch,
	ModelSettingsResponse,
	PromptImage,
	RegenerateResponse,
	RemoteModel,
	ProjectsResponse,
	SessionSnapshot,
	SessionSummary,
	SessionsResponse,
	ThinkingLevelName,
	ToolInfo,
	TreeNode,
	TreeResponse,
	Usage,
} from "../contract/api.ts";
import type { UiArtifact } from "../contract/artifacts.ts";
import type { UiEvent, UiMessage, UiTask, UiTool } from "../contract/events.ts";
import { readableTitle } from "../contract/session-title.ts";
import type { WorkbenchInput } from "../contract/workbench.ts";
import type { AutomationRunContext } from "./tools/automation.ts";
import { APPROVAL_TIMEOUT_MS, ApprovalBroker, type ApprovalDecision } from "./approvals.ts";
import { projectTask } from "./tasks/project.ts";
import { TaskStore } from "./tasks/store.ts";
import { summarizeArgs } from "./workbench-board.ts";
import {
	addImportedModel,
	applyModelEdit,
	applyProviderPatch,
	buildModelSettings,
	createProviderEntry,
	fetchRemoteModels,
	loadModelsJson,
	type ModelsJsonConfig,
	readModelsJsonText,
	removeModel,
	removeProviderEntry,
	restoreModelsJson,
	writeModelsJson,
} from "./model-settings.ts";
import { artifactFromDetails } from "./artifacts.ts";
import { EventProjector, firstUserText, type ImageProjection, type StoredImage, toUiMessage } from "./project.ts";
import { ProjectsStore, discoverSessionDirectories, pathKey } from "./projects.ts";
import { applyBuiltinTools } from "./tools/allowlist.ts";
import { TaskView } from "./tasks/index.ts";
import { createHostExtensions } from "./tools/index.ts";
import { BrowserContextStore } from "./tools/browser-context.ts";
import type { HostExtensionProvider } from "./tools/types.ts";

/** What the kernel can hand to a provider unchanged; anything else it must convert. */
const SUPPORTED_IMAGE_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/webp", "image/gif"];

type KernelModel = {
	provider: string;
	id: string;
	name: string;
	reasoning: boolean;
	contextWindow: number;
	maxTokens: number;
	/** Modalities the model accepts, for example `["text", "image"]`. */
	input: readonly string[];
};

type Subscriber = (event: UiEvent, seq: number) => void;

const MAX_TOOL_OUTPUT = 12_000;
/** Long sessions keep tool rows for history; this bounds a snapshot's tool array. */
const MAX_TOOL_ROWS = 500;
const MAX_TREE_TEXT = 140;
const IDLE_SESSION_TTL_MS = 30 * 60_000;
/** A short TTL keeps the sidebar fresh without re-reading every project on each event. */
const INDEX_TTL_MS = 5_000;
const SWEEP_INTERVAL_MS = 60_000;
/** Each runtime holds an extension runner and possibly MCP connections; keep a ceiling. */
const MAX_ACTIVE_SESSIONS = 12;

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function recordedTime(value: unknown): number | undefined {
	const parsed = typeof value === "number" ? value : Date.parse(String(value ?? ""));
	return Number.isFinite(parsed) ? parsed : undefined;
}

function projectHistory(sessionManager: SessionManager): {
	messages: UiMessage[];
	/** Base64 bytes keyed by `<entryId>:<contentIndex>`, for the page's attachment route. */
	images: Map<string, StoredImage>;
	/** Documents registered by tool calls, keyed by the call that registered them. */
	artifacts: Map<string, UiArtifact>;
} {
	// Display the transcript, not the model's compacted context: a reload must not
	// make older turns disappear just because the context was compacted. Context
	// edits still apply; omitted messages are skipped.
	const branch = sessionManager.getBranch();
	const edits = new Map<string, { replacement: { content: unknown } | null }>();
	for (const entry of branch) {
		if (entry.type === "context_edit") edits.set(entry.targetId, { replacement: entry.replacement });
	}

	const messages: UiMessage[] = [];
	const images = new Map<string, StoredImage>();
	const artifacts = new Map<string, UiArtifact>();
	const projection: ImageProjection = { kind: "history", images };
	for (const entry of branch) {
		const createdAt = recordedTime(entry.timestamp);
		if (entry.type === "message" && entry.message.role === "toolResult") {
			const artifact = artifactFromDetails(entry.message.details, String(entry.message.toolCallId ?? ""));
			if (artifact) artifacts.set(artifact.toolCallId, artifact);
		}
		if (entry.type === "message") {
			const replacement = edits.get(entry.id)?.replacement;
			if (replacement === null) continue;
			const record = replacement ? { ...entry.message, content: replacement.content } : entry.message;
			const projected = toUiMessage(entry.id, record, projection, { createdAt, entryId: entry.id });
			if (projected) messages.push(projected);
			continue;
		}
		if (entry.type === "custom_message" && entry.display) {
			const replacement = edits.get(entry.id)?.replacement;
			if (replacement === null) continue;
			const projected = toUiMessage(
				entry.id,
				{
					role: "custom",
					customType: entry.customType,
					content: replacement ? replacement.content : entry.content,
					display: true,
					timestamp: createdAt,
				},
				projection,
				{ createdAt, entryId: entry.id },
			);
			if (projected) messages.push(projected);
		}
	}
	return { messages, images, artifacts };
}

function titleOf(info: SessionInfo): string {
	return readableTitle(info.name?.trim() || info.firstMessage, "新会话");
}

function toSummary(model: KernelModel, available: boolean) {
	return {
		provider: model.provider,
		id: model.id,
		name: model.name,
		reasoning: model.reasoning,
		contextWindow: model.contextWindow,
		maxTokens: model.maxTokens,
		images: model.input.includes("image"),
		available,
	};
}

/** The text block of an edited message, omitted when the user cleared the text. */
function textBlocksOf(text: string): Array<{ type: "text"; text: string }> {
	return text.trim().length > 0 ? [{ type: "text", text }] : [];
}

/**
 * The page sends `{ data, mimeType }`; the kernel wants a typed block. Both the
 * prompt and a context edit built from an edited message use it.
 */
function toImageBlocks(images: readonly PromptImage[]): Array<{ type: "image"; data: string; mimeType: string }> {
	return images.map((image) => ({ type: "image", data: image.data, mimeType: image.mimeType }));
}

/** Images of a stored user message, for a prompt the page re-sends (regenerate). */
function imagesFromContent(content: unknown): PromptImage[] {
	if (!Array.isArray(content)) return [];
	const images: PromptImage[] = [];
	for (const part of content) {
		if (!part || typeof part !== "object") continue;
		const record = part as { type?: unknown; data?: unknown; mimeType?: unknown };
		if (record.type !== "image" || typeof record.data !== "string") continue;
		const mimeType = record.mimeType;
		if (typeof mimeType !== "string" || !SUPPORTED_IMAGE_TYPES.includes(mimeType)) continue;
		images.push({ data: record.data, mimeType: mimeType as PromptImage["mimeType"] });
	}
	return images;
}

function textFromContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const part of content) {
		if (!part || typeof part !== "object") continue;
		const record = part as { type?: unknown; text?: unknown; thinking?: unknown };
		if (record.type === "text" && typeof record.text === "string") parts.push(record.text);
		if (record.type === "thinking" && typeof record.thinking === "string") parts.push(record.thinking);
	}
	return parts.join("\n").trim();
}

function preview(text: string): string {
	const oneLine = text.replace(/\s+/g, " ").trim();
	return oneLine.length > MAX_TREE_TEXT ? `${oneLine.slice(0, MAX_TREE_TEXT)}…` : oneLine || "(空)";
}

function entryPreview(entry: SessionEntry): { role?: string; text: string } {
	switch (entry.type) {
		case "message": {
			const message = entry.message;
			const role = message.role;
			if (role === "bashExecution") return { role, text: preview(message.command) };
			if (role === "branchSummary" || role === "compactionSummary") {
				return { role, text: preview(message.summary) };
			}
			if (role === "custom") return { role, text: preview(textFromContent(message.content)) };
			return { role, text: preview(textFromContent(message.content)) };
		}
		case "custom_message":
			return { text: preview(textFromContent(entry.content)) };
		case "compaction":
			return { text: `压缩摘要（保留 ${entry.firstKeptEntryId}）` };
		case "branch_summary":
			return { text: `分支摘要：${preview(entry.summary)}` };
		case "session_info":
			return { text: `会话名：${entry.name ?? "(清除)"}` };
		case "model_change":
			return { text: `模型：${entry.provider}/${entry.modelId}` };
		case "thinking_level_change":
			return { text: `思考等级：${entry.thinkingLevel}` };
		case "context_edit":
			return { text: entry.replacement === null ? "从上下文排除" : "改写上下文" };
		case "label":
			return { text: `标签：${entry.label ?? "(清除)"}` };
		case "usage":
			return { text: `用量记录：${entry.kind}` };
		case "custom":
			return { text: `扩展数据：${entry.customType}` };
	}
}

function toTreeNode(
	node: SessionTreeNode,
	activeBranch: ReadonlySet<string>,
	leafId: string | null,
	nodes: TreeNode[],
): void {
	const entry = node.entry;
	const projected = entryPreview(entry);
	nodes.push({
		id: entry.id,
		parentId: entry.parentId,
		entryType: entry.type,
		...(projected.role ? { role: projected.role } : {}),
		text: projected.text,
		createdAt: recordedTime(entry.timestamp) ?? Date.now(),
		...(node.label ? { label: node.label } : {}),
		childCount: node.children.length,
		active: entry.id === leafId,
		onActiveBranch: activeBranch.has(entry.id),
	});
	for (const child of node.children) toTreeNode(child, activeBranch, leafId, nodes);
}

/** One session with its own runtime, view state, and SSE subscribers. */
export class HostedSession {
	readonly id: string;
	readonly runtime: AgentSessionRuntime;
	readonly broker: ApprovalBroker;
	readonly host: SessionHost;
	readonly browserContext: BrowserContextStore;
	readonly tasks: TaskView;

	#session: AgentSession;
	#projector: EventProjector;
	#unsubscribe: (() => void) | null = null;
	#subscribers = new Set<Subscriber>();
	#messages: UiMessage[] = [];
	#images = new Map<string, StoredImage>();
	#artifacts = new Map<string, UiArtifact>();
	#tools = new Map<string, UiTool>();
	#queue: { steering: string[]; followUp: string[] } = { steering: [], followUp: [] };
	#retry: SessionSnapshot["retry"] = null;
	#compaction: SessionSnapshot["compaction"] = null;
	#name: string | undefined;
	#isStreaming = false;
	#runStartedAt: number | undefined;
	#currentMessageId: string | undefined;
	#seq = 0;
	#lastActiveAt = Date.now();
	#disposed = false;

	constructor(options: {
		host: SessionHost;
		runtime: AgentSessionRuntime;
		broker: ApprovalBroker;
		browserContext: BrowserContextStore;
		tasks: TaskView;
	}) {
		this.host = options.host;
		this.runtime = options.runtime;
		this.broker = options.broker;
		this.browserContext = options.browserContext;
		this.tasks = options.tasks;
		// The extension publishes on every change; the page hears it as an event so a
		// live update and a snapshot carry the same projection.
		this.tasks.watch(() => this.broadcast({ kind: "tasks", task: this.tasks.task }));
		this.#session = options.runtime.session;
		this.id = this.#session.sessionId;
		this.#projector = new EventProjector(this.id);
		this.#name = this.#session.sessionName;
		const history = projectHistory(this.#session.sessionManager);
		this.#messages = history.messages;
		this.#images = history.images;
		this.#artifacts = history.artifacts;
		this.#isStreaming = this.#session.isStreaming;
		this.#queue = {
			steering: [...this.#session.getSteeringMessages()],
			followUp: [...this.#session.getFollowUpMessages()],
		};
	}

	get session(): AgentSession {
		return this.#session;
	}

	get cwd(): string {
		return this.#session.sessionManager.getCwd();
	}

	get sessionFile(): string | undefined {
		return this.#session.sessionFile;
	}

	get disposed(): boolean {
		return this.#disposed;
	}

	get subscriberCount(): number {
		return this.#subscribers.size;
	}

	get lastActiveAt(): number {
		return this.#lastActiveAt;
	}

	get isStreaming(): boolean {
		return this.#isStreaming || this.#session.isStreaming;
	}

	get hasMessages(): boolean {
		return this.#messages.length > 0;
	}

	get name(): string | undefined {
		return this.#name;
	}

	title(): string {
		return readableTitle(this.#name?.trim() || firstUserText(this.#messages) || "", "新会话");
	}

	async initialize(): Promise<void> {
		await this.#session.bindExtensions({
			// Extensions report through `ctx.ui.notify`; without a UI context those
			// messages (a failed MCP server, a command that needs a sign-in) vanished.
			// Everything else stays a no-op: this page has no dialogs to answer them.
			uiContext: createHeadlessUIContext({
				notify: (message, level) => this.broadcast({ kind: "notice", level: level ?? "info", message }),
			}),
			abortHandler: () => {
				void this.#session.abort();
			},
			onError: (error) => this.broadcast({ kind: "error", message: error.error }),
			commandContextActions: {
				waitForIdle: () => this.#session.waitForIdle(),
				newSession: async () => {
					await this.host.create();
					return { cancelled: false };
				},
				fork: async (entryId, options) => {
					await this.host.fork(this.id, entryId, options?.position);
					return { cancelled: false };
				},
				navigateTree: async (targetId, options) => {
					const result = await this.#session.navigateTree(targetId, options);
					if (!result.cancelled) this.reloadFromSession("navigate");
					return { cancelled: result.cancelled };
				},
				switchSession: async (sessionPath) => {
					await this.host.openPath(sessionPath);
					return { cancelled: false };
				},
				reload: () => this.#session.reload(),
			},
		});
		this.#unsubscribe = this.#session.subscribe((event) => this.#handle(event));
	}

	subscribe(subscriber: Subscriber): () => void {
		this.#subscribers.add(subscriber);
		this.#lastActiveAt = Date.now();
		return () => {
			this.#subscribers.delete(subscriber);
			this.#lastActiveAt = Date.now();
		};
	}

	snapshot(): SessionSnapshot {
		let stats: ReturnType<AgentSession["getSessionStats"]> | undefined;
		try {
			stats = this.#session.getSessionStats();
		} catch {
			// A corrupt usage entry must not make the whole session unopenable.
		}
		const usage: Usage = {
			input: stats?.tokens.input ?? 0,
			output: stats?.tokens.output ?? 0,
			cacheRead: stats?.tokens.cacheRead ?? 0,
			cacheWrite: stats?.tokens.cacheWrite ?? 0,
			cost: stats?.cost ?? 0,
		};
		const model = this.#session.model;
		const header = this.#session.sessionManager.getHeader();
		return {
			id: this.id,
			...(this.#name ? { name: this.#name } : {}),
			cwd: this.cwd,
			model: model?.id ?? "(none)",
			...(model ? { modelProvider: model.provider } : {}),
			thinkingLevel: this.#session.thinkingLevel,
			availableThinkingLevels: this.#session.getAvailableThinkingLevels(),
			isStreaming: this.#isStreaming || this.#session.isStreaming,
			messages: this.#messages,
			seq: this.#seq,
			tools: [...this.#tools.values()],
			artifacts: [...this.#artifacts.values()],
			queue: this.#queue,
			retry: this.#retry,
			compaction: this.#compaction,
			approvals: this.broker.pending(),
			usage,
			contextUsage: stats?.contextUsage ?? null,
			task: this.tasks.task,
			run: {
				...(this.#runStartedAt === undefined ? {} : { startedAt: this.#runStartedAt }),
				...(this.#currentMessageId === undefined ? {} : { currentMessageId: this.#currentMessageId }),
			},
			...(header?.parentSession ? { parentSessionPath: header.parentSession } : {}),
			persisted: Boolean(this.#session.sessionFile && existsSync(this.#session.sessionFile)),
			projectTrusted: this.#session.settingsManager.isProjectTrusted(),
			trustRequired: this.host.trustDecision(this.cwd) === null,
			fullAccess: this.broker.fullAccess(),
		};
	}

	/** The sidebar row without its project path: only the host knows the registry. */
	summary(): Omit<SessionSummary, "projectPath"> {
		const header = this.#session.sessionManager.getHeader();
		const modified = recordedTime(header?.timestamp) ?? Date.now();
		return {
			id: this.id,
			title: this.title(),
			cwd: this.cwd,
			messageCount: this.#messages.length,
			createdAt: modified,
			updatedAt: this.#isStreaming ? Date.now() : modified,
			...(header?.parentSession ? { parentSessionPath: header.parentSession } : {}),
			running: this.#isStreaming || this.#session.isStreaming,
			persisted: Boolean(this.#session.sessionFile && existsSync(this.#session.sessionFile)),
		};
	}

	broadcast(event: UiEvent): void {
		// The kernel's `thinking_level_changed` carries no model capability list; fill
		// it from the session so the page never blanks the thinking selector.
		const effective =
			event.kind === "thinking" && event.available.length === 0
				? { ...event, available: this.#session.getAvailableThinkingLevels() }
				: event;
		this.#apply(effective);
		this.#seq += 1;
		for (const subscriber of this.#subscribers) {
			try {
				subscriber(effective, this.#seq);
			} catch {
				// A closed SSE stream must not stop the others.
			}
		}
		this.#lastActiveAt = Date.now();
	}

	reloadFromSession(reason: "navigate" | "edit" | "compact" | "trust"): void {
		this.#projector = new EventProjector(this.id);
		const history = projectHistory(this.#session.sessionManager);
		this.#messages = history.messages;
		this.#images = history.images;
		this.#artifacts = history.artifacts;
		this.#tools.clear();
		this.#queue = {
			steering: [...this.#session.getSteeringMessages()],
			followUp: [...this.#session.getFollowUpMessages()],
		};
		this.#retry = null;
		this.#compaction = null;
		this.#currentMessageId = undefined;
		this.#name = this.#session.sessionName;
		this.#isStreaming = this.#session.isStreaming;
		this.broadcast({ kind: "reset", reason });
		this.#emitUsage();
		// The active branch may be shorter or have a different first message now;
		// the sidebar row must follow it.
		this.host.invalidateSessions();
		this.host.broadcastGlobal({ kind: "sessions_changed" });
	}

	/**
	 * Set the metadata the next run sees. The page sends it with every prompt;
	 * omitting it clears the previous tabs so a closed panel cannot leak stale
	 * context into later turns.
	 */
	setBrowserContext(payload: BrowserContextPayload | null): void {
		this.browserContext.set(payload);
	}

	/** Bytes of one transcript image; the page renders it from the attachments route. */
	attachment(entryId: string, index: number): StoredImage | undefined {
		return this.#images.get(`${entryId}:${index}`);
	}

	async prompt(
		text: string,
		images: readonly PromptImage[] = [],
		streamingBehavior?: "steer" | "followUp",
	): Promise<void> {
		// The kernel normalizes (resizes, converts) and persists these; the page only
		// hands over what the user attached.
		const attachments = toImageBlocks(images);
		await this.#session.prompt(text, {
			...(attachments.length > 0 ? { images: attachments } : {}),
			streamingBehavior,
		});
	}

	async abort(): Promise<void> {
		await this.#session.abort();
	}

	async dispose(): Promise<void> {
		if (this.#disposed) return;
		this.#disposed = true;
		this.#unsubscribe?.();
		this.#unsubscribe = null;
		this.browserContext.set(null);
		this.broker.close();
		await this.runtime.dispose();
	}

	decideApproval(id: string, decision: ApprovalDecision): boolean {
		return this.broker.decide(id, decision);
	}

	/** Skip every tool approval for this workspace (persisted), or restore asking. */
	setFullAccess(enabled: boolean): SessionSnapshot {
		this.broker.setFullAccess(enabled);
		this.broadcast({ kind: "full_access", enabled: this.broker.fullAccess() });
		return this.snapshot();
	}

	/** Follow a switch already decided and persisted by another session in the workspace. */
	adoptFullAccess(enabled: boolean): void {
		this.broker.adoptFullAccess(enabled);
		this.broadcast({ kind: "full_access", enabled: this.broker.fullAccess() });
	}

	#handle(event: AgentSessionEvent): void {
		for (const uiEvent of this.#projector.project(event)) this.broadcast(uiEvent);
		if (event.type === "tool_execution_end") {
			const artifact = artifactFromDetails(event.result?.details, event.toolCallId);
			if (artifact) this.broadcast({ kind: "artifact", artifact });
		}
		if (event.type === "message_end" && event.message.role === "assistant") this.#emitUsage();
		if (event.type === "agent_settled") {
			this.#isStreaming = false;
			this.#currentMessageId = undefined;
			this.#emitUsage();
			this.host.broadcastGlobal({ kind: "session_status", id: this.id, running: false });
		}
		if (event.type === "agent_start") {
			this.host.broadcastGlobal({ kind: "session_status", id: this.id, running: true });
		}
		if (event.type === "entry_appended" && event.entry.type === "usage") this.#emitUsage();
		if (event.type === "session_info_changed") {
			this.#name = event.name;
			this.host.broadcastGlobal({ kind: "sessions_changed" });
		}
	}

	#emitUsage(): void {
		try {
			const stats = this.#session.getSessionStats();
			this.broadcast({
				kind: "usage",
				usage: {
					input: stats.tokens.input,
					output: stats.tokens.output,
					cacheRead: stats.tokens.cacheRead,
					cacheWrite: stats.tokens.cacheWrite,
					cost: stats.cost,
				},
				contextUsage: stats.contextUsage ?? null,
			});
		} catch {
			// Usage is informational; a failed stats read must not break the stream.
		}
	}

	#apply(event: UiEvent): void {
		switch (event.kind) {
			case "message": {
				this.#messages = [...this.#messages, event.message];
				if (event.message.role === "assistant") this.#currentMessageId = event.message.id;
				return;
			}
			case "delta": {
				const index = this.#messages.findIndex((message) => message.id === event.messageId);
				if (index < 0) return;
				const message = this.#messages[index];
				if (!message) return;
				const blocks = [...message.blocks];
				const existing = blocks[event.contentIndex];
				const block =
					event.channel === "text"
						? { type: "text" as const, text: (existing?.type === "text" ? existing.text : "") + event.delta }
						: { type: "thinking" as const, text: (existing?.type === "thinking" ? existing.text : "") + event.delta };
				blocks[event.contentIndex] = block;
				this.#messages = this.#messages.map((item, position) =>
					position === index ? { ...message, blocks } : item,
				);
				return;
			}
			case "message_end": {
				const exists = this.#messages.some((message) => message.id === event.message.id);
				this.#messages = exists
					? this.#messages.map((message) => (message.id === event.message.id ? event.message : message))
					: [...this.#messages, event.message];
				if (this.#currentMessageId === event.message.id) this.#currentMessageId = undefined;
				return;
			}
			case "artifact": {
				this.#artifacts.set(event.artifact.toolCallId, event.artifact);
				return;
			}
			case "tool_start": {
				this.#tools.set(event.toolCallId, {
					toolCallId: event.toolCallId,
					toolName: event.toolName,
					state: "running",
					startedAt: Date.now(),
				});
				if (this.#tools.size > MAX_TOOL_ROWS) {
					const oldest = this.#tools.keys().next().value;
					if (oldest !== undefined) this.#tools.delete(oldest);
				}
				return;
			}
			case "tool_update": {
				const target = this.#toolForUpdate(event.toolCallId, event.toolName);
				if (!target) return;
				const next =
					event.mode === "append" ? `${target.output ?? ""}${event.text}` : event.text;
				target.output = next.length > MAX_TOOL_OUTPUT ? `…${next.slice(-MAX_TOOL_OUTPUT)}` : next;
				this.#tools.set(target.toolCallId, target);
				return;
			}
			case "tool_end": {
				const existing = this.#tools.get(event.toolCallId);
				this.#tools.set(event.toolCallId, {
					toolCallId: event.toolCallId,
					toolName: event.toolName,
					state: event.isError ? "error" : "ok",
					startedAt: existing?.startedAt ?? Date.now(),
					...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }),
					...(event.summary ? { summary: event.summary } : {}),
					...(event.patch ? { patch: event.patch } : {}),
					...(existing?.output ? { output: existing.output } : {}),
				});
				return;
			}
			case "status": {
				this.#isStreaming = event.isStreaming;
				if (event.isStreaming) {
					this.#runStartedAt = event.startedAt ?? Date.now();
				} else {
					this.#runStartedAt = undefined;
					this.#currentMessageId = undefined;
				}
				return;
			}
			case "queue": {
				this.#queue = { steering: event.steering, followUp: event.followUp };
				return;
			}
			case "retry": {
				this.#retry = event.retry;
				return;
			}
			case "compaction": {
				this.#compaction = event.compaction;
				return;
			}
			case "session": {
				this.#name = event.name;
				return;
			}
			case "usage": {
				// Snapshot recomputes stats from the session; nothing to cache here.
				return;
			}
			case "thinking": {
				// The projector cannot know the model's available levels; leave the
				// snapshot's `availableThinkingLevels` authoritative.
				return;
			}
			case "approval":
			case "approval_resolved":
				return;
			default:
				return;
		}
	}

	#toolForUpdate(toolCallId: string, toolName: string): UiTool | undefined {
		if (toolCallId) return this.#tools.get(toolCallId);
		// `bash_execution_update` for a user `!` command has no tool call id. Attach
		// it to the only running bash command, if there is exactly one.
		const running = [...this.#tools.values()].filter(
			(tool) => tool.state === "running" && tool.toolName === toolName,
		);
		return running.length === 1 ? running[0] : undefined;
	}
}

/** Extra capabilities a host build can append to the built-in extension providers. */
export interface SessionHostOptions {
	extensionProviders?: readonly HostExtensionProvider[];
}

export class SessionHost {
	#projects!: ProjectsStore;
	#sessions = new Map<string, HostedSession>();
	#extensionProviders: readonly HostExtensionProvider[];
	/** In-flight runtime creation by session id; concurrent opens must not build two. */
	#pendingHosts = new Map<string, Promise<HostedSession>>();
	/** Auth and model catalog are agent-wide; every session shares one ModelRuntime. */
	#modelRuntime: Promise<ModelRuntime> | null = null;
	#listeners = new Set<(event: HostEvent) => void>();
	#currentId: string | null = null;
	#trust: ProjectTrustStore | null = null;
	/** Session files of every registered project, rebuilt on a short TTL. */
	#index: { at: number; entries: Map<string, SessionInfo> } | null = null;
	#indexing: Promise<void> | null = null;
	/** Bumped on every invalidation so an older scan cannot install its result. */
	#indexVersion = 0;
	/** Replayed task contracts by session id, keyed by the file's mtime. */
	#taskCache = new Map<string, { modified: number; task: UiTask | null }>();
	/** Run metadata waiting for the session's extensions to be built, keyed by session id. */
	#runContexts = new Map<string, AutomationRunContext>();
	#sweep: ReturnType<typeof setInterval> | null = null;
	#disposed = false;

	constructor(options: SessionHostOptions = {}) {
		this.#extensionProviders = options.extensionProviders ?? [];
	}

	/** Load the project registry; the page creates or reopens a session after its first list. */
	async init(cwd: string): Promise<void> {
		this.#projects = new ProjectsStore();
		this.#projects.load(cwd);
		this.#trust = new ProjectTrustStore(getAgentDir());
		this.#sweep = setInterval(() => void this.#sweepIdle(), SWEEP_INTERVAL_MS);
		this.#sweep.unref?.();
	}

	/** New sessions without an explicit project land here. */
	get cwd(): string {
		return this.#projects.defaultPath ?? this.#projects.list()[0]?.path ?? process.cwd();
	}

	get defaultPath(): string | null {
		return this.#projects.defaultPath;
	}

	/** The session the page opened last; survives a server restart. */
	get lastSessionId(): string | null {
		return this.#projects.lastSessionId;
	}

	/**
	 * The workspace the page is looking at: the open session's cwd, else the
	 * default. Settings that are per project (MCP, trust) resolve against this.
	 */
	get activeCwd(): string {
		const hosted = this.#currentId ? this.#sessions.get(this.#currentId) : undefined;
		return hosted && !hosted.disposed ? hosted.cwd : this.cwd;
	}

	get currentId(): string | null {
		return this.#currentId;
	}

	/**
	 * Every tool approval waiting in a loaded session, soonest deadline first.
	 * Approvals live in memory, so a session this process does not host has none.
	 */
	pendingInputs(): WorkbenchInput[] {
		const approvals: Extract<WorkbenchInput, { kind: "approval" }>[] = [];
		for (const hosted of this.#sessions.values()) {
			if (hosted.disposed) continue;
			const projectPath = this.#projectPathFor(hosted.cwd);
			for (const approval of hosted.broker.pending()) {
				approvals.push({
					kind: "approval",
					id: approval.id,
					sessionId: hosted.id,
					projectPath,
					projectName: this.#projectName(projectPath),
					sessionTitle: hosted.title(),
					toolName: approval.toolName,
					argsText: summarizeArgs(approval.args),
					createdAt: approval.createdAt,
					deadlineAt: approval.createdAt + APPROVAL_TIMEOUT_MS,
				});
			}
		}
		return approvals.sort((left, right) => left.deadlineAt - right.deadlineAt);
	}

	/** Answer one request by id; the session that asked owns the decision. */
	decideInput(id: string, decision: ApprovalDecision): boolean {
		for (const hosted of this.#sessions.values()) {
			if (hosted.broker.has(id)) return hosted.decideApproval(id, decision);
		}
		return false;
	}

	/**
	 * The task contract of one session: the live view when it is loaded, else a
	 * replay of its file, cached by mtime so a board refresh costs a stat rather
	 * than a parse.
	 */
	async taskOf(id: string): Promise<UiTask | null> {
		const hosted = this.#sessions.get(id);
		if (hosted && !hosted.disposed) return hosted.tasks.task;
		await this.#refreshIndex();
		const info = this.#index?.entries.get(id);
		if (!info) return null;
		const modified = info.modified.getTime();
		const cached = this.#taskCache.get(id);
		if (cached && cached.modified === modified) return cached.task;
		let task: UiTask | null = null;
		try {
			const store = new TaskStore();
			store.replay(SessionManager.open(info.path).getBranch());
			task = projectTask(store.state);
		} catch {
			// A file being written, or already rotated, is not an error here: the board
			// simply has no contract for that session.
			task = null;
		}
		// Bounded so a long-running process does not keep every replay in memory.
		if (this.#taskCache.size > 200) this.#taskCache.clear();
		this.#taskCache.set(id, { modified, task });
		return task;
	}

	trustDecision(cwd: string): boolean | null {
		try {
			return this.#trust?.get(cwd) ?? null;
		} catch {
			return null;
		}
	}

	subscribe(listener: (event: HostEvent) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	broadcastGlobal(event: HostEvent): void {
		for (const listener of this.#listeners) {
			try {
				listener(event);
			} catch {
				// A closed stream must not stop the others.
			}
		}
	}

	/** Every session of every registered project, newest first. */
	async list(): Promise<SessionsResponse> {
		await this.#refreshIndex();
		const current = this.#currentId ? this.#sessions.get(this.#currentId) : undefined;
		const sessions: SessionSummary[] = [];
		for (const info of this.#index?.entries.values() ?? []) {
			const hosted = this.#sessions.get(info.id);
			const projectPath = this.#projectPathFor(info.cwd);
			if (hosted && hosted.title() !== "新会话") {
				const summary = hosted.summary();
				sessions.push({
					...summary,
					projectPath,
					createdAt: info.created.getTime(),
					updatedAt: hosted.isStreaming ? Date.now() : info.modified.getTime(),
					// The loaded runtime knows the active branch; the file's total also counts
					// abandoned branches from regenerate/fork.
					messageCount: summary.messageCount,
				});
				continue;
			}
			sessions.push({
				id: info.id,
				title: titleOf(info),
				cwd: info.cwd,
				projectPath,
				messageCount: info.messageCount,
				createdAt: info.created.getTime(),
				updatedAt: info.modified.getTime(),
				...(info.parentSessionPath ? { parentSessionPath: info.parentSessionPath } : {}),
				running: hosted?.isStreaming ?? false,
				persisted: true,
			});
		}
		for (const hosted of this.#sessions.values()) {
			if (sessions.some((session) => session.id === hosted.id)) continue;
			// An empty session has no file; switching away from it discards it. Only
			// keep the one the page is looking at, so "new" does not pile up rows.
			if (!hosted.hasMessages && hosted.id !== this.#currentId) continue;
			sessions.push({ ...hosted.summary(), projectPath: this.#projectPathFor(hosted.cwd) });
		}
		sessions.sort((left, right) => right.updatedAt - left.updatedAt);
		const lastId = this.#projects.lastSessionId;
		const currentId =
			current?.id ??
			(lastId && sessions.some((session) => session.id === lastId) ? lastId : null);
		return { sessions, currentId };
	}

	/** Registered projects plus the directories found on disk but not added yet. */
	async projects(): Promise<ProjectsResponse> {
		await this.#refreshIndex();
		const counts = new Map<string, { sessionCount: number; lastUsedAt: number }>();
		for (const info of this.#index?.entries.values() ?? []) {
			const key = pathKey(info.cwd);
			const entry = counts.get(key) ?? { sessionCount: 0, lastUsedAt: 0 };
			entry.sessionCount += 1;
			entry.lastUsedAt = Math.max(entry.lastUsedAt, info.modified.getTime());
			counts.set(key, entry);
		}
		// An open, unsaved session has no file yet but appears in the rail, so the
		// settings count must include it or the two views disagree.
		for (const hosted of this.#sessions.values()) {
			if (this.#index?.entries.has(hosted.id)) continue;
			if (!hosted.hasMessages && hosted.id !== this.#currentId) continue;
			const key = pathKey(this.#projectPathFor(hosted.cwd));
			const entry = counts.get(key) ?? { sessionCount: 0, lastUsedAt: 0 };
			entry.sessionCount += 1;
			entry.lastUsedAt = Math.max(entry.lastUsedAt, Date.now());
			counts.set(key, entry);
		}
		const defaultPath = this.#projects.defaultPath;
		const projects = this.#projects.list().map((project) => {
			const count = counts.get(pathKey(project.path));
			return {
				path: project.path,
				name: project.name,
				pinned: project.pinned,
				isDefault: defaultPath !== null && pathKey(defaultPath) === pathKey(project.path),
				sessionCount: count?.sessionCount ?? 0,
				lastUsedAt: Math.max(project.lastUsedAt, count?.lastUsedAt ?? 0),
				trusted: this.trustDecision(project.path) === true,
			};
		});
		projects.sort(
			(left, right) =>
				Number(right.pinned) - Number(left.pinned) ||
				Number(right.isDefault) - Number(left.isDefault) ||
				right.lastUsedAt - left.lastUsedAt,
		);
		return {
			projects,
			unregistered: discoverSessionDirectories(this.#projects.list().map((project) => project.path)),
			defaultPath,
		};
	}

	/** Add a directory to the sidebar; `makeDefault` also points new sessions at it. */
	async addProject(input: { path: string; name?: string; makeDefault?: boolean }): Promise<void> {
		const project = this.#projects.add(input.path, input.name);
		if (input.makeDefault) this.#projects.setDefault(project.path);
		this.invalidateSessions();
		this.broadcastGlobal({ kind: "sessions_changed" });
	}

	async updateProject(input: { path: string; name?: string; pinned?: boolean; makeDefault?: boolean }): Promise<void> {
		this.#projects.update(input.path, input);
		this.broadcastGlobal({ kind: "sessions_changed" });
	}

	/** Remove a directory from the sidebar; its session files stay on disk. */
	async removeProject(path: string): Promise<void> {
		this.#projects.remove(path);
		this.invalidateSessions();
		this.broadcastGlobal({ kind: "sessions_changed" });
	}

	async create(projectPath?: string): Promise<HostedSession> {
		const cwd = projectPath ? this.#requireProject(projectPath).path : this.cwd;
		const previousId = this.#currentId;
		const hosted = await this.#host(SessionManager.create(cwd));
		this.#currentId = hosted.id;
		this.#projects.touch(cwd);
		this.#projects.setLastSessionId(hosted.id);
		// The kernel treats an empty session as disposable: switching away leaves no
		// file. Match that here instead of keeping a runtime for every new click.
		await this.#dropEmpty(previousId, hosted.id);
		this.broadcastGlobal({ kind: "sessions_changed" });
		return hosted;
	}

	/**
	 * Create a session for a background automation run. It deliberately does not
	 * become the page's current session: the user may be reading another one.
	 * The run context reaches the session's extensions through the factory.
	 */
	async createBackground(cwd: string, runContext: AutomationRunContext): Promise<HostedSession> {
		const manager = SessionManager.create(cwd);
		const id = manager.getSessionId();
		this.#runContexts.set(id, runContext);
		try {
			return await this.#host(manager);
		} finally {
			this.#runContexts.delete(id);
		}
	}

	/**
	 * Create a session for something outside the page — a Feishu chat. It joins the
	 * session list like any other and keeps its tool allowlist, but it must not
	 * become the page's current session: the user may be reading another one.
	 */
	async createRemote(cwd: string): Promise<HostedSession> {
		const hosted = await this.#host(SessionManager.create(cwd));
		this.#projects.touch(cwd);
		this.broadcastGlobal({ kind: "sessions_changed" });
		return hosted;
	}

	async ensure(id: string): Promise<HostedSession> {
		const existing = this.#sessions.get(id);
		if (existing && !existing.disposed) return existing;
		const path = await this.#findSessionPath(id);
		if (!path) throw new Error(`Unknown session ${id}`);
		return this.#host(SessionManager.open(path));
	}

	/** Open a session by id and make it the page's current session. It does not abort any run. */
	async open(id: string): Promise<HostedSession> {
		const previousId = this.#currentId;
		const hosted = await this.ensure(id);
		this.#currentId = hosted.id;
		this.#projects.touch(hosted.cwd);
		this.#projects.setLastSessionId(hosted.id);
		await this.#dropEmpty(previousId, hosted.id);
		return hosted;
	}

	async openPath(path: string): Promise<HostedSession> {
		const previousId = this.#currentId;
		const manager = SessionManager.open(path);
		const hosted = await this.#host(manager);
		this.#currentId = hosted.id;
		this.#projects.touch(hosted.cwd);
		this.#projects.setLastSessionId(hosted.id);
		await this.#dropEmpty(previousId, hosted.id);
		return hosted;
	}

	async delete(id: string): Promise<boolean> {
		const hosted = this.#sessions.get(id);
		const path = hosted ? hosted.sessionFile : await this.#findSessionPath(id);
		if (!path) {
			if (!hosted) return false;
			// An empty session has no file; disposing the runtime is the deletion.
			await hosted.dispose();
			this.#sessions.delete(id);
			if (this.#currentId === id) this.#currentId = null;
			if (this.#projects.lastSessionId === id) this.#projects.setLastSessionId(null);
			this.invalidateSessions();
			this.broadcastGlobal({ kind: "session_deleted", id });
			this.broadcastGlobal({ kind: "sessions_changed" });
			return true;
		}
		if (hosted) {
			await hosted.dispose();
			this.#sessions.delete(id);
		}
		this.#deleteFile(path);
		if (this.#currentId === id) this.#currentId = null;
		if (this.#projects.lastSessionId === id) this.#projects.setLastSessionId(null);
		this.invalidateSessions();
		this.broadcastGlobal({ kind: "session_deleted", id });
		this.broadcastGlobal({ kind: "sessions_changed" });
		return true;
	}

	async rename(id: string, name: string): Promise<void> {
		const hosted = this.#sessions.get(id);
		if (hosted) {
			hosted.session.setSessionName(name);
			hosted.broadcast({ kind: "session", id, name });
			this.invalidateSessions();
			this.broadcastGlobal({ kind: "sessions_changed" });
			return;
		}
		const path = await this.#findSessionPath(id);
		if (!path) throw new Error(`Unknown session ${id}`);
		SessionManager.open(path).appendSessionInfo(name);
		this.invalidateSessions();
		this.broadcastGlobal({ kind: "sessions_changed" });
	}

	async fork(sourceId: string, entryId: string, position: "before" | "at" = "before"): Promise<HostedSession> {
		const source = await this.ensure(sourceId);
		await this.#requireIdle(source);
		const file = source.sessionFile;
		if (!file || !existsSync(file)) throw new Error("这个会话还没有落盘，先发送一条消息再分叉。");
		const manager = SessionManager.open(file, source.session.sessionManager.getCustomSessionDir(), source.cwd);
		const entry = manager.getEntry(entryId);
		if (!entry) throw new Error(`找不到消息 ${entryId}`);
		let targetLeafId: string | null;
		if (position === "at") {
			targetLeafId = entry.id;
		} else {
			if (entry.type !== "message" || entry.message.role !== "user") {
				throw new Error("只能从用户消息之前分叉。");
			}
			targetLeafId = entry.parentId;
		}
		if (!targetLeafId) {
			const fresh = SessionManager.create(source.cwd, source.session.sessionManager.getCustomSessionDir());
			fresh.newSession({ parentSession: source.sessionFile });
			const hosted = await this.#host(fresh);
			this.#currentId = hosted.id;
			this.invalidateSessions();
			this.broadcastGlobal({ kind: "sessions_changed" });
			return hosted;
		}
		const path = manager.createBranchedSession(targetLeafId);
		if (!path) throw new Error("分叉失败。");
		const hosted = await this.#host(SessionManager.open(path));
		this.#currentId = hosted.id;
		this.invalidateSessions();
		this.broadcastGlobal({ kind: "sessions_changed" });
		return hosted;
	}

	async tree(id: string): Promise<TreeResponse> {
		const hosted = await this.ensure(id);
		const manager = hosted.session.sessionManager;
		const active = new Set(manager.getBranch().map((entry) => entry.id));
		const nodes: TreeNode[] = [];
		for (const node of manager.getTree()) toTreeNode(node, active, manager.getLeafId(), nodes);
		return { nodes, leafId: manager.getLeafId() };
	}

	async editMessage(
		id: string,
		entryId: string,
		content: string,
		resend: boolean,
		images: readonly PromptImage[] = [],
	): Promise<SessionSnapshot> {
		const hosted = await this.ensure(id);
		await this.#requireIdle(hosted);
		const entry = hosted.session.sessionManager.getEntry(entryId);
		if (!entry) throw new Error(`找不到消息 ${entryId}`);
		if (resend) {
			if (entry.type !== "message" || entry.message.role !== "user") {
				throw new Error("只有用户消息可以编辑后重发。");
			}
			const result = await hosted.session.navigateTree(entryId);
			if (result.cancelled) throw new Error("编辑被取消。");
			hosted.reloadFromSession("navigate");
			// The page sends the edited text as a normal prompt after it applies this
			// snapshot. Starting the run here races the HTTP response and can stream
			// into a message list the page is about to replace.
			return hosted.snapshot();
		}
		// A message the user edited in place: the model must see exactly what the
		// page shows, so the images it kept travel with the rewritten content.
		const replacement = images.length > 0 ? [...textBlocksOf(content), ...toImageBlocks(images)] : content;
		hosted.session.sessionManager.appendContextEdit(entryId, { content: replacement });
		hosted.session.refreshContext();
		hosted.reloadFromSession("edit");
		return hosted.snapshot();
	}

	async regenerate(id: string, entryId: string): Promise<RegenerateResponse> {
		const hosted = await this.ensure(id);
		await this.#requireIdle(hosted);
		const manager = hosted.session.sessionManager;
		const branch = manager.getBranch();
		const index = branch.findIndex((entry) => entry.id === entryId);
		if (index < 0) throw new Error("这条消息不在当前分支上。");
		let userEntryId: string | undefined;
		for (let position = index - 1; position >= 0; position -= 1) {
			const entry = branch[position];
			if (entry?.type === "message" && entry.message.role === "user") {
				userEntryId = entry.id;
				break;
			}
		}
		if (!userEntryId) throw new Error("这条回答之前没有用户消息。");
		// Use the projected text, not the raw entry: a context edit may have
		// rewritten this message and the model must see the edited version.
		let userText = "";
		let userImages: PromptImage[] = [];
		for (const entry of manager.buildSessionProjection().entries) {
			if (entry.sourceEntry.id !== userEntryId) continue;
			for (const message of entry.messages) {
				if (message.role !== "user") continue;
				userText = textFromContent(message.content);
				userImages = imagesFromContent(message.content);
			}
		}
		const result = await hosted.session.navigateTree(userEntryId);
		if (result.cancelled) throw new Error("重新生成被取消。");
		hosted.reloadFromSession("navigate");
		const promptText = userText || result.editorText || "";
		if (!promptText && userImages.length === 0) throw new Error("这条用户消息没有内容可重发。");
		return {
			snapshot: hosted.snapshot(),
			prompt: promptText,
			...(userImages.length > 0 ? { images: userImages } : {}),
		};
	}

	async omitMessage(id: string, entryId: string): Promise<SessionSnapshot> {
		const hosted = await this.ensure(id);
		await this.#requireIdle(hosted);
		hosted.session.sessionManager.appendContextEdit(entryId, null);
		hosted.session.refreshContext();
		hosted.reloadFromSession("edit");
		return hosted.snapshot();
	}

	async navigate(id: string, entryId: string, summarize = false): Promise<SessionSnapshot> {
		const hosted = await this.ensure(id);
		await this.#requireIdle(hosted);
		const result = await hosted.session.navigateTree(entryId, { summarize });
		if (result.cancelled) throw new Error("切换分支被取消。");
		hosted.reloadFromSession("navigate");
		return hosted.snapshot();
	}

	async compact(id: string, instructions?: string): Promise<SessionSnapshot> {
		const hosted = await this.ensure(id);
		await this.#requireIdle(hosted);
		await hosted.session.compact(instructions);
		hosted.reloadFromSession("compact");
		return hosted.snapshot();
	}

	async clearQueue(id: string): Promise<SessionSnapshot> {
		const hosted = await this.ensure(id);
		hosted.session.clearQueue();
		return hosted.snapshot();
	}

	/**
	 * Switch the workspace's approval mode and tell every open session in that
	 * workspace: each broker caches the flag, so a sibling would otherwise keep
	 * asking (or keep skipping) until it restarted.
	 */
	async setFullAccess(id: string, enabled: boolean): Promise<SessionSnapshot> {
		const hosted = await this.ensure(id);
		const snapshot = hosted.setFullAccess(enabled);
		for (const other of this.#sessions.values()) {
			if (other === hosted || other.disposed || other.cwd !== hosted.cwd) continue;
			other.adoptFullAccess(enabled);
		}
		return snapshot;
	}

	/**
	 * Apply a configuration change to the sessions that are not mid-run. A running
	 * session is reported instead of interrupted: its output is the user's, not
	 * ours to stop for a settings change.
	 */
	async reloadSessions(): Promise<{ reloaded: number; busy: string[] }> {
		let reloaded = 0;
		const busy: string[] = [];
		for (const hosted of this.#sessions.values()) {
			if (hosted.disposed) continue;
			if (hosted.isStreaming) {
				busy.push(hosted.id);
				continue;
			}
			try {
				await hosted.session.reload();
				hosted.reloadFromSession("trust");
				reloaded += 1;
			} catch {
				busy.push(hosted.id);
			}
		}
		if (reloaded > 0) this.broadcastGlobal({ kind: "sessions_changed" });
		return { reloaded, busy };
	}

	async setTrust(id: string, trusted: boolean): Promise<SessionSnapshot> {
		const hosted = await this.ensure(id);
		await this.#requireIdle(hosted);
		this.#trust?.set(hosted.cwd, trusted);
		hosted.session.settingsManager.setProjectTrusted(trusted);
		await hosted.session.reload();
		hosted.reloadFromSession("trust");
		this.broadcastGlobal({ kind: "sessions_changed" });
		return hosted.snapshot();
	}

	async listModels(sessionId?: string): Promise<{
		current: ReturnType<typeof toSummary> | null;
		models: ReturnType<typeof toSummary>[];
		providers: Array<{ id: string; configured: boolean; source?: string; label?: string; custom: boolean; modelCount: number }>;
	}> {
		const hosted = sessionId ? await this.ensure(sessionId) : await this.#current();
		const modelRuntime = hosted.session.modelRuntime;
		const models: readonly KernelModel[] = modelRuntime.getModels();
		// The page only surfaces allowlisted builtins plus providers defined in
		// models.json, so the picker needs to know which is which.
		const configProviders = new Set(Object.keys((await loadModelsJson()).providers));
		const providers: Array<{ id: string; configured: boolean; source?: string; label?: string; custom: boolean; modelCount: number }> = [];
		for (const provider of modelRuntime.getProviders()) {
			const status = modelRuntime.getProviderAuthStatus(provider.id);
			const modelCount = models.filter((model) => model.provider === provider.id).length;
			if (modelCount === 0) continue;
			providers.push({
				id: provider.id,
				configured: status.configured,
				...(status.source ? { source: status.source } : {}),
				...(status.label ? { label: status.label } : {}),
				custom: configProviders.has(provider.id),
				modelCount,
			});
		}
		const configured = new Map(providers.map((provider) => [provider.id, provider.configured]));
		const current = hosted.session.model;
		return {
			current: current ? toSummary(current, configured.get(current.provider) ?? false) : null,
			models: models.map((model) => toSummary(model, configured.get(model.provider) ?? false)),
			providers,
		};
	}

	async modelSettings(): Promise<ModelSettingsResponse> {
		const runtime = await this.#modelRuntimeFor();
		return buildModelSettings(runtime, await loadModelsJson());
	}

	/** Create a provider in models.json. The kernel composes it once api and baseUrl are set. */
	async createModelProvider(request: CreateProviderRequest): Promise<ModelSettingsResponse> {
		const runtime = await this.#modelRuntimeFor();
		if (runtime.getProvider(request.id)) {
			throw new Error(`提供方 ${request.id} 已存在，请选择其他 ID`);
		}
		const config = await loadModelsJson();
		if (Object.hasOwn(config.providers, request.id)) {
			throw new Error(`提供方 ${request.id} 已在 models.json 中定义`);
		}
		await this.#mutateModelConfig((next) =>
			createProviderEntry(next, request.id, { name: request.name, api: request.api, baseUrl: request.baseUrl }),
		);
		return this.modelSettings();
	}

	/**
		 * Remove the provider's models.json entry. A provider that only exists there is
		 * deleted outright; one that overlays a builtin keeps the builtin and only loses
		 * the overrides. Sessions currently running one of its models must switch first.
		 */
	async deleteModelProvider(providerId: string): Promise<ModelSettingsResponse> {
		for (const hosted of this.#sessions.values()) {
			if (hosted.session.model?.provider === providerId) {
				throw new Error("当前会话正在使用该提供方，请先切换到其他模型");
			}
		}
		let removed = false;
		await this.#mutateModelConfig((config) => {
			removed = removeProviderEntry(config, providerId);
		});
		if (!removed) throw new Error(`提供方 ${providerId} 在 models.json 中没有可删除的配置`);
		return this.modelSettings();
	}

	async updateModelProvider(providerId: string, patch: ModelProviderPatch): Promise<ModelSettingsResponse> {
		const runtime = await this.#modelRuntimeFor();
		if (!runtime.getProvider(providerId)) throw new Error(`Unknown provider ${providerId}`);
		await this.#mutateModelConfig((config) => applyProviderPatch(config, providerId, patch));
		return this.modelSettings();
	}

	async editModel(providerId: string, modelId: string, patch: ModelEdit): Promise<ModelSettingsResponse> {
		const runtime = await this.#modelRuntimeFor();
		if (!runtime.getProvider(providerId)) throw new Error(`Unknown provider ${providerId}`);
		const exists = runtime.getModel(providerId, modelId) !== undefined;
		await this.#mutateModelConfig((config) => applyModelEdit(config, providerId, modelId, patch, exists));
		return this.modelSettings();
	}

	async deleteModel(providerId: string, modelId: string): Promise<ModelSettingsResponse> {
		for (const hosted of this.#sessions.values()) {
			const current = hosted.session.model;
			if (current?.provider === providerId && current.id === modelId) {
				throw new Error("当前会话正在使用该模型，请先切换到其他模型");
			}
		}
		let removed = false;
		await this.#mutateModelConfig((config) => {
			removed = removeModel(config, providerId, modelId);
		});
		if (!removed) throw new Error(`模型 ${providerId}/${modelId} 没有可删除的自定义配置或覆盖`);
		return this.modelSettings();
	}

	async importModels(
		providerId: string,
		models: RemoteModel[],
	): Promise<{ settings: ModelSettingsResponse; imported: number; skipped: number }> {
		const runtime = await this.#modelRuntimeFor();
		if (!runtime.getProvider(providerId)) throw new Error(`Unknown provider ${providerId}`);
		let imported = 0;
		let skipped = 0;
		await this.#mutateModelConfig((config) => {
			for (const model of models) {
				if (addImportedModel(config, providerId, model, runtime.getModel(providerId, model.id) !== undefined)) {
					imported++;
				} else {
					skipped++;
				}
			}
		});
		return { settings: await this.modelSettings(), imported, skipped };
	}

	async fetchProviderModels(providerId: string): Promise<RemoteModel[]> {
		return fetchRemoteModels(await this.#modelRuntimeFor(), providerId);
	}

	async setModel(id: string, provider: string, modelId: string, persist = true): Promise<ReturnType<typeof toSummary>> {
		const hosted = await this.ensure(id);
		const model = hosted.session.modelRuntime.getModel(provider, modelId);
		if (!model) throw new Error(`Unknown model ${provider}/${modelId}`);
		await hosted.session.setModel(model, { persist });
		hosted.broadcast({ kind: "model", provider, model: model.id, name: model.name });
		hosted.broadcast({
			kind: "thinking",
			level: hosted.session.thinkingLevel,
			available: hosted.session.getAvailableThinkingLevels(),
		});
		return toSummary(model, true);
	}

	/** Persist an API key through the provider's own api-key login flow. */
	async saveProviderApiKey(id: string, providerId: string, apiKey: string): Promise<void> {
		const hosted = await this.ensure(id);
		const runtime = hosted.session.modelRuntime;
		if (!runtime.getProvider(providerId)) throw new Error(`Unknown provider ${providerId}`);
		const controller = new AbortController();
		try {
			await runtime.login(providerId, "api_key", {
				signal: controller.signal,
				prompt: async (prompt) => {
					if (prompt.type === "secret") return apiKey;
					if (prompt.type === "text" && /key|token|密钥/i.test(prompt.message)) return apiKey;
					throw new Error(`提供方 ${providerId} 需要额外配置：${prompt.message}`);
				},
				notify: () => {},
			});
		} finally {
			controller.abort();
		}
	}

	async setThinking(id: string, level: ThinkingLevelName, persist = true): Promise<ThinkingLevelName> {
		const hosted = await this.ensure(id);
		hosted.session.setThinkingLevel(level, { persist });
		const effective = hosted.session.thinkingLevel;
		hosted.broadcast({
			kind: "thinking",
			level: effective,
			available: hosted.session.getAvailableThinkingLevels(),
		});
		return effective;
	}

	/**
	 * The skills the session's resource loader holds, with its diagnostics. The
	 * loader is the only place that knows what trust, settings, packages and the
	 * project overlay produced, so the library reads it instead of rescanning.
	 */
	async skills(id: string): Promise<{ skills: Skill[]; diagnostics: ResourceDiagnostic[] }> {
		const hosted = await this.ensure(id);
		return hosted.session.resourceLoader.getSkills();
	}

	async extensions(id: string): Promise<LoadExtensionsResult> {
		const hosted = await this.ensure(id);
		return hosted.session.resourceLoader.getExtensions();
	}

	async tools(id: string): Promise<ToolInfo[]> {
		const hosted = await this.ensure(id);
		const active = new Set(hosted.session.getActiveToolNames());
		return hosted.session.getAllTools().map((tool) => ({
			name: tool.name,
			description: tool.description,
			active: active.has(tool.name),
			exposure: tool.exposure,
			...(tool.namespace ? { namespace: tool.namespace.name } : {}),
			source: tool.sourceInfo.path,
		}));
	}

	async exportSession(id: string, format: "html" | "jsonl"): Promise<{ content: string; filename: string; contentType: string }> {
		const hosted = await this.ensure(id);
		// The kernel's default output goes to process.cwd(); keep exports in a temp
		// directory so downloading a transcript never pollutes the workspace.
		const directory = mkdtempSync(join(tmpdir(), "milo-web-export-"));
		try {
			const path =
				format === "html"
					? await hosted.session.exportToHtml(join(directory, "session.html"))
					: hosted.session.exportToJsonl(join(directory, "session.jsonl"));
			const content = readFileSync(path, "utf8");
			const safe = hosted.title().replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80) || "session";
			return {
				content,
				filename: `${safe}.${format === "html" ? "html" : "jsonl"}`,
				contentType: format === "html" ? "text/html; charset=utf-8" : "application/x-ndjson; charset=utf-8",
			};
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	}

	async dispose(): Promise<void> {
		if (this.#disposed) return;
		this.#disposed = true;
		if (this.#sweep) clearInterval(this.#sweep);
		const sessions = [...this.#sessions.values()];
		this.#sessions.clear();
		await Promise.all(sessions.map((session) => session.dispose().catch(() => undefined)));
	}

	/** Drop the cached session-file list; the next read re-scans registered projects. */
	invalidateSessions(): void {
		this.#index = null;
		this.#indexing = null;
		this.#indexVersion += 1;
	}

	/**
	 * Read every registered project's session list in parallel. The kernel's
	 * per-directory list is what keeps this bounded: unregistered directories are
	 * discovered separately and never parsed here.
	 */
	async #refreshIndex(force = false): Promise<void> {
		if (!force && this.#index && Date.now() - this.#index.at < INDEX_TTL_MS) return;
		if (this.#indexing) return this.#indexing;
		const version = this.#indexVersion;
		const indexing = (async () => {
			const entries = new Map<string, SessionInfo>();
			const listings = await Promise.all(
				this.#projects.list().map(async (project) => {
					const infos = await SessionManager.list(project.path).catch(() => []);
					return infos.map((info) => (info.cwd ? info : { ...info, cwd: project.path }));
				}),
			);
			for (const infos of listings) {
				for (const info of infos) entries.set(info.id, info);
			}
			if (version === this.#indexVersion) this.#index = { at: Date.now(), entries };
		})();
		this.#indexing = indexing;
		try {
			await indexing;
		} finally {
			if (this.#indexing === indexing) this.#indexing = null;
		}
	}

	/** Locate a session by id across registered projects, then restored directories. */
	async #findSessionPath(id: string): Promise<string | undefined> {
		await this.#refreshIndex();
		const cached = this.#index?.entries.get(id);
		if (cached) return cached.path;
		await this.#refreshIndex(true);
		const refreshed = this.#index?.entries.get(id);
		if (refreshed) return refreshed.path;
		const registered = this.#projects.list();
		for (const project of registered) {
			const path = SessionManager.findById(project.path, id);
			if (path) return path;
		}
		// A session can be opened before its directory was added; finding it lets the
		// page show the transcript, and adding the project is one click.
		for (const directory of discoverSessionDirectories(registered.map((project) => project.path))) {
			const path = SessionManager.findById(directory.path, id);
			if (path) return path;
		}
		return undefined;
	}

	#projectPathFor(cwd: string): string {
		return this.#projects.find(cwd)?.path ?? cwd;
	}

	/** The registry's name for a path; a directory added by hand still reads as something. */
	#projectName(path: string): string {
		return this.#projects.find(path)?.name ?? basename(path);
	}

	#requireProject(path: string): { path: string } {
		const project = this.#projects.find(path);
		if (!project) throw new Error(`未添加的工作空间：${path}`);
		return project;
	}

	async #host(manager: SessionManager): Promise<HostedSession> {
		const id = manager.getSessionId();
		const existing = this.#sessions.get(id);
		if (existing && !existing.disposed) return existing;
		const pending = this.#pendingHosts.get(id);
		if (pending) return pending;
		const creation = this.#createHost(manager).finally(() => this.#pendingHosts.delete(id));
		this.#pendingHosts.set(id, creation);
		return creation;
	}

	async #createHost(manager: SessionManager): Promise<HostedSession> {
		const id = manager.getSessionId();
		const runContext = this.#runContexts.get(id);
		this.#runContexts.delete(id);
		let hosted: HostedSession | undefined;
		const broker = new ApprovalBroker(
			{
				onAsk: (request) => {
					hosted?.broadcast({ kind: "approval", approval: request });
					this.broadcastGlobal({ kind: "sessions_changed" });
					this.broadcastGlobal({ kind: "pending_input_changed", sessionId: id });
				},
				onResolved: (approvalId) => {
					hosted?.broadcast({ kind: "approval_resolved", id: approvalId });
					this.broadcastGlobal({ kind: "pending_input_changed", sessionId: id });
				},
			},
			manager.getCwd(),
			undefined,
			runContext
				? {
						allowedTools: runContext.allowedTools,
						fullAccess: runContext.fullAccess,
						allowMcp: runContext.allowMcp,
					}
				: null,
		);
		const browserContext = new BrowserContextStore();
		const tasks = new TaskView();
		const runtime = await createAgentSessionRuntime(this.#factory(broker, browserContext, tasks, runContext), {
			cwd: manager.getCwd(),
			agentDir: getAgentDir(),
			sessionManager: manager,
		});
		hosted = new HostedSession({ host: this, runtime, broker, browserContext, tasks });
		this.#sessions.set(id, hosted);
		try {
			await hosted.initialize();
			// New chat sessions declare the allowlist; sessions with a recorded
			// loadout keep their tools (including tool_search results) and only gain
			// it. Automation sessions preserve `report` and the tools of their run.
			applyBuiltinTools(hosted.session, { preserveExisting: runContext !== undefined });
		} catch (error) {
			this.#sessions.delete(id);
			await hosted.dispose().catch(() => undefined);
			throw error;
		}
		await this.#evictOverflow();
		return hosted;
	}

	async #mutateModelConfig(mutate: (config: ModelsJsonConfig) => void): Promise<void> {
		const runtime = await this.#modelRuntimeFor();
		const before = await readModelsJsonText();
		try {
			const config = await loadModelsJson();
			mutate(config);
			await writeModelsJson(config);
			await runtime.refresh();
			const error = runtime.getError();
			if (error && (/models\.json/i.test(error) || /Provider "/.test(error))) {
				throw new Error(error);
			}
			await this.#syncSessionModels(runtime);
		} catch (error) {
			await restoreModelsJson(before);
			await runtime.refresh();
			await this.#syncSessionModels(runtime);
			throw error;
		}
	}

	async #syncSessionModels(runtime: ModelRuntime): Promise<void> {
		for (const hosted of this.#sessions.values()) {
			const current = hosted.session.model;
			if (!current) continue;
			const next = runtime.getModel(current.provider, current.id);
			if (!next) continue;
			try {
				await hosted.session.setModel(next, { persist: false });
				hosted.broadcast({ kind: "model", provider: next.provider, model: next.id, name: next.name });
			} catch {
				// An active turn may reject a model swap; the next request will still
				// resolve the refreshed catalog.
			}
		}
	}

	#modelRuntimeFor(): Promise<ModelRuntime> {
		if (this.#modelRuntime) return this.#modelRuntime;
		const promise = ModelRuntime.create({
			authPath: join(getAgentDir(), "auth.json"),
			modelsPath: join(getAgentDir(), "models.json"),
		});
		this.#modelRuntime = promise;
		promise.catch(() => {
			if (this.#modelRuntime === promise) this.#modelRuntime = null;
		});
		return promise;
	}

	#factory(
		broker: ApprovalBroker,
		browserContext: BrowserContextStore,
		tasks: TaskView,
		runContext: AutomationRunContext | undefined,
	): CreateAgentSessionRuntimeFactory {
		return async ({ cwd, agentDir, sessionManager, sessionStartEvent }) => {
			const trust = this.trustDecision(cwd);
			const services = await createAgentSessionServices({
				cwd,
				agentDir,
				modelRuntime: await this.#modelRuntimeFor(),
				resourceLoaderReloadOptions: {
					resolveProjectTrust: async () => trust ?? false,
				},
				resourceLoaderOptions: {
					extensionFactories: createHostExtensions(
						{ approvals: broker, browserContext, tasks, ...(runContext ? { runContext } : {}) },
						this.#extensionProviders,
					),
				},
			});
			const created = await createAgentSessionFromServices({
				services,
				sessionManager,
				sessionStartEvent,
			});
			return { ...created, services, diagnostics: services.diagnostics };
		};
	}

	async #current(): Promise<HostedSession> {
		if (this.#currentId) {
			const hosted = this.#sessions.get(this.#currentId);
			if (hosted && !hosted.disposed) return hosted;
		}
		return this.create();
	}

	async #requireIdle(hosted: HostedSession): Promise<void> {
		if (hosted.session.isStreaming) throw new Error("请先停止当前回合。");
		if (hosted.session.isCompacting) throw new Error("压缩进行中，请稍候。");
	}

	#deleteFile(path: string): void {
		// Prefer the platform trash so a mis-click is recoverable. `trash` is a CLI
		// convention on macOS/Linux; when it is missing, move the file into the
		// session directory's .trash folder, which `SessionManager.list` ignores.
		const trash = spawnSync("trash", [path], { stdio: "ignore" });
		if (!trash.error && trash.status === 0) return;
		const directory = join(dirname(path), ".trash");
		try {
			mkdirSync(directory, { recursive: true });
			renameSync(path, join(directory, `${Date.now()}-${basename(path)}`));
		} catch {
			rmSync(path, { force: true });
		}
	}

	/** Keep the runtime pool bounded; running or subscribed sessions are never evicted. */
	async #evictOverflow(): Promise<void> {
		while (this.#sessions.size > MAX_ACTIVE_SESSIONS) {
			let victim: HostedSession | undefined;
			for (const hosted of this.#sessions.values()) {
				if (hosted.id === this.#currentId || hosted.isStreaming || hosted.subscriberCount > 0) continue;
				if (!victim || hosted.lastActiveAt < victim.lastActiveAt) victim = hosted;
			}
			if (!victim) return;
			this.#sessions.delete(victim.id);
			await victim.dispose().catch(() => undefined);
		}
	}

	/** Dispose an empty, idle session with no attached stream; keeps "new" from piling up runtimes. */
	async #dropEmpty(id: string | null, keepId: string): Promise<void> {
		if (!id || id === keepId) return;
		const hosted = this.#sessions.get(id);
		if (
			!hosted ||
			hosted.session.isStreaming ||
			hosted.isStreaming ||
			hosted.hasMessages ||
			hosted.subscriberCount > 0
		)
			return;
		this.#sessions.delete(id);
		await hosted.dispose().catch(() => undefined);
	}

	async #sweepIdle(): Promise<void> {
		if (this.#disposed) return;
		const now = Date.now();
		for (const [id, hosted] of this.#sessions) {
			if (hosted.subscriberCount > 0 || hosted.isStreaming || hosted.session.isStreaming) continue;
			// Empty sessions are disposable in the kernel; reclaim them sooner than
			// a real transcript that a page may reopen.
			const ttl = hosted.hasMessages ? IDLE_SESSION_TTL_MS : 5 * 60_000;
			if (now - hosted.lastActiveAt < ttl) continue;
			this.#sessions.delete(id);
			if (this.#currentId === id) this.#currentId = null;
			await hosted.dispose().catch(() => undefined);
		}
	}
}
