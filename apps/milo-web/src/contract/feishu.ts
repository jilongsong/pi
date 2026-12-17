// The Feishu connector as the settings page sees it: whether the long connection
// is up, which chats are bound to which sessions, and what it has been doing.
//
// The page never sends the stored secret back, so `appSecret` is write-only: a
// read returns an empty string plus `configured`, and a save that sends an empty
// secret keeps the one on disk.
import { z } from "zod";

/** Whether a group message has to @ the bot before it is answered. */
export const feishuGroupPolicySchema = z.enum(["mention", "all"]);
export type FeishuGroupPolicy = z.infer<typeof feishuGroupPolicySchema>;

export const feishuConfigSchema = z.object({
	appId: z.string().trim().max(128),
	appSecret: z.string().trim().max(256),
	/** Where a new Feishu session is created; empty means the active project. */
	projectPath: z.string().trim().max(1024),
	groupPolicy: feishuGroupPolicySchema,
	/** Stream the answer into one card instead of one text message per step. */
	streamingCard: z.boolean(),
	/** Send tool approvals to the chat as a card with buttons. */
	approvalCards: z.boolean(),
	enabled: z.boolean(),
	/**
	 * Write-only: the lark MCP server's user identity. Empty keeps what is stored,
	 * because the page never receives a token back.
	 */
	larkUserToken: z.string().trim().max(4096),
	/** Write-only: renews the access token; without one the token simply expires. */
	larkRefreshToken: z.string().trim().max(4096),
	/** Must match a redirect URL registered in the app console; the OAuth flow needs it. */
	redirectUri: z.string().trim().max(512),
});
export type FeishuConfig = z.infer<typeof feishuConfigSchema>;

export const feishuConfigPatchSchema = feishuConfigSchema.partial();
export type FeishuConfigPatch = z.infer<typeof feishuConfigPatchSchema>;

export const feishuStateSchema = z.enum(["off", "connecting", "online", "error"]);
export type FeishuState = z.infer<typeof feishuStateSchema>;

export const feishuStatusSchema = z.object({
	state: feishuStateSchema,
	/** Why the last start failed, or what the connection is waiting for. */
	message: z.string().optional(),
	startedAt: z.number().optional(),
	botName: z.string().optional(),
	/** An app id and secret are stored. */
	configured: z.boolean(),
	config: feishuConfigSchema,
});
export type FeishuStatus = z.infer<typeof feishuStatusSchema>;

/** Whether the lark MCP server has a live user identity, and until when. */
export const larkUserTokenSchema = z.object({
	present: z.boolean(),
	expiresAt: z.number().optional(),
	expired: z.boolean(),
	scope: z.string().optional(),
});
export type LarkUserToken = z.infer<typeof larkUserTokenSchema>;

/** One chat (or one thread inside a chat) and the session it drives. */
export const feishuBindingSchema = z.object({
	/** `chat:<chat_id>`, or `chat:<chat_id>:thread:<thread_id>` for a reply chain. */
	bindingKey: z.string(),
	chatId: z.string(),
	chatName: z.string().optional(),
	threadId: z.string().optional(),
	sessionId: z.string(),
	sessionTitle: z.string().optional(),
	running: z.boolean(),
	/** User messages taken from this chat since the binding was created. */
	messages: z.number(),
	updatedAt: z.number(),
	lastText: z.string().optional(),
});
export type FeishuBinding = z.infer<typeof feishuBindingSchema>;

export const feishuLogEntrySchema = z.object({
	at: z.number(),
	level: z.enum(["info", "warn", "error"]),
	text: z.string(),
});
export type FeishuLogEntry = z.infer<typeof feishuLogEntrySchema>;

export const feishuResponseSchema = z.object({
	status: feishuStatusSchema,
	bindings: z.array(feishuBindingSchema),
	/** Oldest first, bounded; the page shows the tail. */
	log: z.array(feishuLogEntrySchema),
	userToken: larkUserTokenSchema,
});
export type FeishuResponse = z.infer<typeof feishuResponseSchema>;

export const feishuToggleSchema = z.object({ enabled: z.boolean() });
export type FeishuToggle = z.infer<typeof feishuToggleSchema>;

/** Sends a test card to a chat, so the operator can see the whole path work. */
export const feishuTestRequestSchema = z.object({ chatId: z.string().trim().min(1).max(128) });
export type FeishuTestRequest = z.infer<typeof feishuTestRequestSchema>;
