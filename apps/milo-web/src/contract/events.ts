// What the server sends to the page: a small, serializable projection of the
// agent's messages and events. Raw AgentSession events never cross this line:
// their `details` values are `unknown` and may not survive structured cloning.
import { z } from "zod";

export const uiBlockSchema = z.discriminatedUnion("type", [
	z.object({ type: z.literal("text"), text: z.string() }),
	z.object({ type: z.literal("thinking"), text: z.string() }),
	z.object({ type: z.literal("toolCall"), id: z.string(), name: z.string(), args: z.unknown() }),
	z.object({
		type: z.literal("toolResult"),
		toolCallId: z.string(),
		isError: z.boolean(),
		text: z.string(),
		/** Unified diff when the tool changed a file; absent for other tools. */
		patch: z.string().optional(),
	}),
]);
export type UiBlock = z.infer<typeof uiBlockSchema>;

export const uiMessageSchema = z.object({
	/** Server-assigned UI id: `m<n>` for a live turn, the first projection id for history. */
	id: z.string(),
	/** Session entry this message was persisted as. History always has it; a live turn gets it at `message_end`. */
	entryId: z.string().optional(),
	role: z.enum(["user", "assistant", "toolResult", "system"]),
	blocks: z.array(uiBlockSchema),
	createdAt: z.number(),
	/** Provider/runtime failure for this message (auth, network, rate limit). */
	error: z.string().optional(),
	/** True when the user stopped the turn; the error text is not a failure then. */
	aborted: z.boolean().optional(),
});
export type UiMessage = z.infer<typeof uiMessageSchema>;

export const uiToolSchema = z.object({
	toolCallId: z.string(),
	toolName: z.string(),
	state: z.enum(["running", "ok", "error"]),
	startedAt: z.number(),
	durationMs: z.number().optional(),
	/** One-line result summary, kept for a snapshot after the tool finished. */
	summary: z.string().optional(),
	/** Unified diff for file-changing tools. */
	patch: z.string().optional(),
	/** Streamed output tail, capped by the server. */
	output: z.string().optional(),
});
export type UiTool = z.infer<typeof uiToolSchema>;

export const uiApprovalSchema = z.object({
	id: z.string(),
	toolCallId: z.string(),
	toolName: z.string(),
	args: z.unknown(),
	createdAt: z.number(),
});
export type UiApproval = z.infer<typeof uiApprovalSchema>;

export const uiRetrySchema = z.object({
	attempt: z.number(),
	maxAttempts: z.number(),
	delayMs: z.number(),
	errorMessage: z.string().optional(),
});
export type UiRetry = z.infer<typeof uiRetrySchema>;

export const uiCompactionSchema = z.object({
	reason: z.enum(["manual", "threshold", "overflow"]),
	startedAt: z.number(),
	summary: z.string().optional(),
	aborted: z.boolean().optional(),
	errorMessage: z.string().optional(),
});
export type UiCompaction = z.infer<typeof uiCompactionSchema>;

export const contextUsageSchema = z.object({
	tokens: z.number().nullable(),
	contextWindow: z.number(),
	percent: z.number().nullable(),
});
export type ContextUsage = z.infer<typeof contextUsageSchema>;

export const uiEventSchema = z.discriminatedUnion("kind", [
	/** A message appeared (empty or partial): render it now, fill via deltas. */
	z.object({ kind: z.literal("message"), message: uiMessageSchema }),
	/** Text or thinking grew. contentIndex addresses the block within the message. */
	z.object({
		kind: z.literal("delta"),
		messageId: z.string(),
		contentIndex: z.number(),
		channel: z.enum(["text", "thinking"]),
		delta: z.string(),
	}),
	/** The message is complete: replace the rendered one with this. */
	z.object({ kind: z.literal("message_end"), message: uiMessageSchema }),
	z.object({
		kind: z.literal("tool_start"),
		toolCallId: z.string(),
		toolName: z.string(),
		args: z.unknown(),
	}),
	/**
	 * A running tool emitted output. Bash sends a full snapshot (`replace`); a
	 * delta channel such as `bash_execution_update` appends.
	 */
	z.object({
		kind: z.literal("tool_update"),
		toolCallId: z.string(),
		toolName: z.string(),
		text: z.string(),
		mode: z.enum(["replace", "append"]),
	}),
	z.object({
		kind: z.literal("tool_end"),
		toolCallId: z.string(),
		toolName: z.string(),
		isError: z.boolean(),
		durationMs: z.number().optional(),
		/** One-line result summary for the status line, not the full output. */
		summary: z.string(),
		/** Unified diff for file-changing tools; the step renders it inline. */
		patch: z.string().optional(),
	}),
	/** One low-level run started or the session settled (retries and queues are done). */
	z.object({
		kind: z.literal("status"),
		isStreaming: z.boolean(),
		startedAt: z.number().optional(),
	}),
	/** Queued steering/follow-up messages changed. */
	z.object({
		kind: z.literal("queue"),
		steering: z.array(z.string()),
		followUp: z.array(z.string()),
	}),
	/** Automatic retry started, finished, or was cleared. `retry` is null when none is pending. */
	z.object({ kind: z.literal("retry"), retry: uiRetrySchema.nullable() }),
	/** Compaction started or ended. `compaction` is null when it is not running. */
	z.object({
		kind: z.literal("compaction"),
		compaction: uiCompactionSchema.nullable(),
	}),
	/** The session changed its model; every open page follows the same choice. */
	z.object({ kind: z.literal("model"), provider: z.string(), model: z.string(), name: z.string() }),
	/** The session switched thinking levels; `available` is for the new model. */
	z.object({
		kind: z.literal("thinking"),
		level: z.string(),
		available: z.array(z.string()),
	}),
	/** Session metadata changed (name/title). */
	z.object({ kind: z.literal("session"), id: z.string(), name: z.string().optional() }),
	/** Token/cost and context usage after a completed message or a settled run. */
	z.object({
		kind: z.literal("usage"),
		usage: z.object({
			input: z.number(),
			output: z.number(),
			cacheRead: z.number(),
			cacheWrite: z.number(),
			cost: z.number().optional(),
		}),
		contextUsage: contextUsageSchema.nullable(),
	}),
	/** A tool call is waiting for the user's decision. */
	z.object({ kind: z.literal("approval"), approval: uiApprovalSchema }),
	z.object({ kind: z.literal("approval_resolved"), id: z.string() }),
	/** The workspace switched its blanket allow on or off; every open page follows. */
	z.object({ kind: z.literal("full_access"), enabled: z.boolean() }),
	/** The active session changed shape: refetch the snapshot (and, for create/delete, the list). */
	z.object({
		kind: z.literal("reset"),
		reason: z.enum(["switch", "create", "rename", "edit", "delete", "fork", "navigate", "compact", "trust"]),
	}),
	z.object({ kind: z.literal("error"), message: z.string() }),
	/**
	 * An extension told the user something (an MCP server failed to connect, a
	 * command needs a sign-in). The page shows it as a transient notice: it is not
	 * part of the transcript.
	 */
	z.object({
		kind: z.literal("notice"),
		level: z.enum(["info", "warning", "error"]),
		message: z.string(),
	}),
]);
export type UiEvent = z.infer<typeof uiEventSchema>;

/** SSE `ui` payload: the sequence lets a late snapshot lose to newer live events. */
export const uiEnvelopeSchema = z.object({
	sessionId: z.string(),
	seq: z.number(),
	event: uiEventSchema,
});
export type UiEnvelope = z.infer<typeof uiEnvelopeSchema>;
