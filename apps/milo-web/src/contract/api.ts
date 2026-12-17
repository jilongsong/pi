// REST shapes shared by the server and the page. Every session-scoped route
// carries its session id, so the page can keep several sessions alive without a
// server-side "current" switch.
import { z } from "zod";
import { uiArtifactSchema } from "./artifacts.ts";
import {
	contextUsageSchema,
	uiApprovalSchema,
	uiCompactionSchema,
	uiMessageSchema,
	uiRetrySchema,
	uiTaskSchema,
	uiToolSchema,
} from "./events.ts";

export const usageSchema = z.object({
	input: z.number(),
	output: z.number(),
	cacheRead: z.number(),
	cacheWrite: z.number(),
	cost: z.number().optional(),
});
export type Usage = z.infer<typeof usageSchema>;

/** Thinking levels the kernel accepts; the session narrows these to the current model. */
export const thinkingLevelSchema = z.enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
export type ThinkingLevelName = z.infer<typeof thinkingLevelSchema>;

export const sessionSnapshotSchema = z.object({
	id: z.string(),
	/** User-set name, absent for an unnamed session. */
	name: z.string().optional(),
	cwd: z.string(),
	model: z.string(),
	/** Provider of `model`; absent while no model is selected. */
	modelProvider: z.string().optional(),
	thinkingLevel: thinkingLevelSchema,
	/** Levels the current model supports, in the order the kernel offers them. */
	availableThinkingLevels: z.array(thinkingLevelSchema),
	isStreaming: z.boolean(),
	messages: z.array(uiMessageSchema),
	/** Monotonic per-session event sequence. A snapshot is authoritative up to this number. */
	seq: z.number(),
	/** Tool calls that are running or finished in this session, keyed by tool call id. */
	tools: z.array(uiToolSchema),
	/** Documents the agent registered, keyed by the call that registered them. */
	artifacts: z.array(uiArtifactSchema),
	queue: z.object({
		steering: z.array(z.string()),
		followUp: z.array(z.string()),
	}),
	retry: uiRetrySchema.nullable(),
	compaction: uiCompactionSchema.nullable(),
	approvals: z.array(uiApprovalSchema),
	usage: usageSchema.optional(),
	contextUsage: contextUsageSchema.nullable(),
	/** The task contract this session is executing, if any. */
	task: uiTaskSchema.nullable(),
	run: z.object({
		startedAt: z.number().optional(),
		currentMessageId: z.string().optional(),
	}),
	/** Set when this session was forked from another one. */
	parentSessionPath: z.string().optional(),
	/** False for a new session that has no file yet. */
	persisted: z.boolean(),
	/** Whether project-level settings/extensions were loaded for this session. */
	projectTrusted: z.boolean(),
	/** True when the project has no trust decision yet and is running untrusted. */
	trustRequired: z.boolean(),
	/** True when this workspace skips every tool approval (persisted per workspace). */
	fullAccess: z.boolean(),
});
export type SessionSnapshot = z.infer<typeof sessionSnapshotSchema>;

/** One row of the sidebar: what the kernel's SessionManager knows plus this host's run state. */
export const sessionSummarySchema = z.object({
	id: z.string(),
	/** Session name, else the first user message, else a placeholder. */
	title: z.string(),
	cwd: z.string(),
	/** The registered project this session belongs to; its own cwd when unregistered. */
	projectPath: z.string(),
	messageCount: z.number(),
	createdAt: z.number(),
	updatedAt: z.number(),
	parentSessionPath: z.string().optional(),
	/** True while this session has an active run. */
	running: z.boolean(),
	persisted: z.boolean(),
});
export type SessionSummary = z.infer<typeof sessionSummarySchema>;

export const sessionsResponseSchema = z.object({
	/** Most recently updated first. */
	sessions: z.array(sessionSummarySchema),
	/** The session the page last opened; always present in `sessions` when set. */
	currentId: z.string().nullable(),
});
export type SessionsResponse = z.infer<typeof sessionsResponseSchema>;

/** A directory the sidebar lists: its sessions live in the kernel's per-cwd store. */
export const projectSchema = z.object({
	path: z.string(),
	name: z.string(),
	pinned: z.boolean(),
	isDefault: z.boolean(),
	sessionCount: z.number(),
	lastUsedAt: z.number(),
	/** True when a trust decision exists and permits project resources. */
	trusted: z.boolean(),
});
export type Project = z.infer<typeof projectSchema>;

export const unregisteredProjectSchema = z.object({
	path: z.string(),
	sessionCount: z.number(),
	lastUsedAt: z.number(),
});
export type UnregisteredProject = z.infer<typeof unregisteredProjectSchema>;

export const projectsResponseSchema = z.object({
	/** Pinned first, then the default, then most recently used. */
	projects: z.array(projectSchema),
	/** Session directories found on disk but not in the registry. */
	unregistered: z.array(unregisteredProjectSchema),
	defaultPath: z.string().nullable(),
});
export type ProjectsResponse = z.infer<typeof projectsResponseSchema>;

export const addProjectRequestSchema = z.object({
	path: z.string().trim().min(1),
	name: z.string().trim().min(1).max(120).optional(),
	makeDefault: z.boolean().optional(),
});
export type AddProjectRequest = z.infer<typeof addProjectRequestSchema>;

export const updateProjectRequestSchema = z.object({
	path: z.string().trim().min(1),
	name: z.string().trim().min(1).max(120).optional(),
	pinned: z.boolean().optional(),
	makeDefault: z.boolean().optional(),
});
export type UpdateProjectRequest = z.infer<typeof updateProjectRequestSchema>;

export const removeProjectRequestSchema = z.object({
	path: z.string().trim().min(1),
});
export type RemoveProjectRequest = z.infer<typeof removeProjectRequestSchema>;

/** New sessions go to this project; omitted means the configured default. */
export const createSessionRequestSchema = z.object({
	projectPath: z.string().trim().min(1).optional(),
});
export type CreateSessionRequest = z.infer<typeof createSessionRequestSchema>;

/** Images one prompt may carry. Models cap lower; this only bounds the request body. */
export const MAX_PROMPT_IMAGES = 10;
/** Base64 characters per image. The kernel resizes and re-encodes before sending to the model. */
export const MAX_PROMPT_IMAGE_CHARS = 12_000_000;

/** One image the page attaches to a prompt. The kernel accepts these four formats. */
export const promptImageSchema = z.object({
	data: z.string().min(1).max(MAX_PROMPT_IMAGE_CHARS),
	mimeType: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]),
});
export type PromptImage = z.infer<typeof promptImageSchema>;

/**
 * Regenerate rewinds first; the host starts the new run only after the page has
 * the snapshot. The images come back because the page re-sends the prompt.
 */
export const regenerateResponseSchema = z.object({
	snapshot: sessionSnapshotSchema,
	prompt: z.string(),
	images: z.array(promptImageSchema).optional(),
});
export type RegenerateResponse = z.infer<typeof regenerateResponseSchema>;

export const promptRequestSchema = z
	.object({
		/** Empty is allowed when at least one image is attached. */
		text: z.string(),
		images: z.array(promptImageSchema).max(MAX_PROMPT_IMAGES).optional(),
		/** Required when streaming: "steer" interrupts, "followUp" waits. */
		streamingBehavior: z.enum(["steer", "followUp"]).optional(),
		/**
		 * Browser tab metadata for this turn. Unknown here on purpose: the server
		 * validates it with agent-browser's parser before it reaches the prompt.
		 */
		browserContext: z.unknown().optional(),
	})
	.refine((value) => value.text.trim().length > 0 || (value.images?.length ?? 0) > 0, {
		message: "a prompt needs text or at least one image",
	});
export type PromptRequest = z.infer<typeof promptRequestSchema>;

export const renameRequestSchema = z.object({
	name: z.string().trim().min(1).max(120),
});
export type RenameRequest = z.infer<typeof renameRequestSchema>;

export const forkRequestSchema = z.object({
	entryId: z.string().min(1),
	position: z.enum(["before", "at"]).optional(),
});
export type ForkRequest = z.infer<typeof forkRequestSchema>;

export const editMessageRequestSchema = z
	.object({
		/** Empty is allowed while images remain attached. */
		content: z.string(),
		/** The message's images after the edit: kept, removed, or added in the page. */
		images: z.array(promptImageSchema).max(MAX_PROMPT_IMAGES).optional(),
		/**
		 * Rewind to the message's parent; the page sends the edited text as a normal
		 * prompt after applying the returned snapshot. False rewrites model context.
		 */
		resend: z.boolean().optional(),
	})
	.refine((value) => value.content.trim().length > 0 || (value.images?.length ?? 0) > 0, {
		message: "a message needs text or at least one image",
	});
export type EditMessageRequest = z.infer<typeof editMessageRequestSchema>;

export const navigateRequestSchema = z.object({
	entryId: z.string().min(1),
	summarize: z.boolean().optional(),
});
export type NavigateRequest = z.infer<typeof navigateRequestSchema>;

export const compactRequestSchema = z.object({
	instructions: z.string().optional(),
});
export type CompactRequest = z.infer<typeof compactRequestSchema>;

export const approvalDecisionSchema = z.object({
	decision: z.enum(["once", "session", "always", "deny"]),
});
export type ApprovalDecision = z.infer<typeof approvalDecisionSchema>["decision"];

export const trustRequestSchema = z.object({
	trusted: z.boolean(),
});
export type TrustRequest = z.infer<typeof trustRequestSchema>;

export const fullAccessRequestSchema = z.object({
	enabled: z.boolean(),
});
export type FullAccessRequest = z.infer<typeof fullAccessRequestSchema>;

/** One model the kernel can run, as the page needs it: identity, limits, and whether auth is configured. */
export const modelSummarySchema = z.object({
	provider: z.string(),
	id: z.string(),
	name: z.string(),
	reasoning: z.boolean(),
	contextWindow: z.number(),
	maxTokens: z.number(),
	/** True when the model accepts image input; the composer gates its attach button on it. */
	images: z.boolean(),
	/** True when the provider has a usable API key or OAuth credential. */
	available: z.boolean(),
});
export type ModelSummary = z.infer<typeof modelSummarySchema>;

/** Auth state of one provider, independent of how many models it contributes. */
export const providerStatusSchema = z.object({
	id: z.string(),
	configured: z.boolean(),
	/** Where the credential comes from, when the kernel reports it. */
	source: z.string().optional(),
	/** Credential label, e.g. the environment variable name. */
	label: z.string().optional(),
	/** True when this provider has an entry in models.json; the page always surfaces these. */
	custom: z.boolean(),
	modelCount: z.number(),
});
export type ProviderStatus = z.infer<typeof providerStatusSchema>;

export const modelsResponseSchema = z.object({
	/** The model the session runs now; null before the first selection. */
	current: modelSummarySchema.nullable(),
	models: z.array(modelSummarySchema),
	providers: z.array(providerStatusSchema),
});
export type ModelsResponse = z.infer<typeof modelsResponseSchema>;

export const setModelRequestSchema = z.object({
	provider: z.string().min(1),
	id: z.string().min(1),
	/** Write the choice to settings.json so the next start uses it. Default: true. */
	persist: z.boolean().optional(),
});
export type SetModelRequest = z.infer<typeof setModelRequestSchema>;

export const setThinkingRequestSchema = z.object({
	level: thinkingLevelSchema,
	/** Write the level to settings.json as the default. Default: true. */
	persist: z.boolean().optional(),
});
export type SetThinkingRequest = z.infer<typeof setThinkingRequestSchema>;

export const providerApiKeyRequestSchema = z.object({
	apiKey: z.string().trim().min(1),
});
export type ProviderApiKeyRequest = z.infer<typeof providerApiKeyRequestSchema>;

/** One effective model plus where its limits come from. */
export const modelSettingsModelSchema = z.object({
	id: z.string(),
	name: z.string(),
	contextWindow: z.number(),
	maxTokens: z.number(),
	reasoning: z.boolean(),
	/** True when the model accepts image input; the composer gates attachments on it. */
	images: z.boolean(),
	source: z.enum(["builtin", "custom", "override"]),
	overridden: z.boolean(),
});
export type ModelSettingsModel = z.infer<typeof modelSettingsModelSchema>;

export const modelSettingsProviderSchema = z.object({
	id: z.string(),
	name: z.string(),
	baseUrl: z.string().optional(),
	api: z.string().optional(),
	configured: z.boolean(),
	source: z.string().optional(),
	label: z.string().optional(),
	/** True when this provider has an entry in models.json. */
	custom: z.boolean(),
	models: z.array(modelSettingsModelSchema),
});
export type ModelSettingsProvider = z.infer<typeof modelSettingsProviderSchema>;

export const modelSettingsResponseSchema = z.object({
	providers: z.array(modelSettingsProviderSchema),
});
export type ModelSettingsResponse = z.infer<typeof modelSettingsResponseSchema>;

export const modelProviderPatchSchema = z.object({
	name: z.string().optional(),
	baseUrl: z.string().optional(),
	api: z.string().optional(),
});
export type ModelProviderPatch = z.infer<typeof modelProviderPatchSchema>;

/** A new provider is written to models.json; the kernel needs api and baseUrl to compose it. */
export const createProviderRequestSchema = z.object({
	id: z
		.string()
		.trim()
		.regex(/^[A-Za-z][A-Za-z0-9._-]{0,63}$/, "Provider ID must start with a letter and use only letters, digits, dot, underscore, or dash"),
	name: z.string().trim().max(120).optional(),
	api: z.string().trim().min(1),
	baseUrl: z.string().trim().min(1),
});
export type CreateProviderRequest = z.infer<typeof createProviderRequestSchema>;

export const modelEditSchema = z.object({
	name: z.string().optional(),
	contextWindow: z.number().int().positive().optional(),
	maxTokens: z.number().int().positive().optional(),
	reasoning: z.boolean().optional(),
	/** Accept image input. Undefined leaves the current modalities alone. */
	images: z.boolean().optional(),
});
export type ModelEdit = z.infer<typeof modelEditSchema>;

export const importModelsRequestSchema = z.object({
	models: z
		.array(
			z.object({
				id: z.string().min(1),
				name: z.string().optional(),
				contextWindow: z.number().int().positive().optional(),
				maxTokens: z.number().int().positive().optional(),
				reasoning: z.boolean().optional(),
			}),
		)
		.min(1),
});
export type ImportModelsRequest = z.infer<typeof importModelsRequestSchema>;

export const remoteModelSchema = z.object({
	id: z.string(),
	name: z.string().optional(),
	contextWindow: z.number().optional(),
	maxTokens: z.number().optional(),
});
export type RemoteModel = z.infer<typeof remoteModelSchema>;

export const remoteModelsResponseSchema = z.object({
	models: z.array(remoteModelSchema),
});
export type RemoteModelsResponse = z.infer<typeof remoteModelsResponseSchema>;

export const toolInfoSchema = z.object({
	name: z.string(),
	description: z.string().optional(),
	active: z.boolean(),
	/** How the model reaches the tool; direct tools are declared when active. */
	exposure: z.enum(["direct", "model-only", "codemode", "deferred", "hidden"]).optional(),
	/** Namespace used by codemode and tool_search, for example "browser". */
	namespace: z.string().optional(),
	/** Synthetic path such as `builtin:read`, `<inline:browser>`, or an extension file. */
	source: z.string().optional(),
});
export type ToolInfo = z.infer<typeof toolInfoSchema>;

export const toolsResponseSchema = z.object({
	tools: z.array(toolInfoSchema),
});
export type ToolsResponse = z.infer<typeof toolsResponseSchema>;

export const treeNodeSchema = z.object({
	id: z.string(),
	parentId: z.string().nullable(),
	entryType: z.string(),
	role: z.string().optional(),
	/** Short text used by the tree list. */
	text: z.string(),
	createdAt: z.number(),
	label: z.string().optional(),
	childCount: z.number(),
	/** True for the entry the active branch currently ends at. */
	active: z.boolean(),
	/** True when this entry sits on the active branch. */
	onActiveBranch: z.boolean(),
});
export type TreeNode = z.infer<typeof treeNodeSchema>;

export const treeResponseSchema = z.object({
	nodes: z.array(treeNodeSchema),
	leafId: z.string().nullable(),
});
export type TreeResponse = z.infer<typeof treeResponseSchema>;

export const apiErrorSchema = z.object({
	error: z.string(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

/** Events on the global stream: the sidebar list and run indicators, not session content. */
export const hostEventSchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("sessions_changed") }),
	z.object({ kind: z.literal("session_status"), id: z.string(), running: z.boolean() }),
	z.object({ kind: z.literal("session_deleted"), id: z.string() }),
	// Automations live beside sessions: the page refreshes its list when one runs
	// or is edited, and re-reads the scheduler status with it.
	z.object({
		kind: z.literal("automation_changed"),
		reason: z.enum(["created", "updated", "deleted", "run", "scheduler"]),
	}),
	/** An MCP server was added, changed, removed, or signed in: refetch the settings page. */
	z.object({ kind: z.literal("mcp_changed") }),
	/** A tool approval appeared or was answered: the workbench inbox refetches. */
	z.object({ kind: z.literal("pending_input_changed"), sessionId: z.string() }),
	/** A project card or the focus changed for another reason the page cannot infer. */
	z.object({ kind: z.literal("workbench_changed") }),
]);
export type HostEvent = z.infer<typeof hostEventSchema>;
