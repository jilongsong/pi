// Connectors as the library shows them: every outside chat system Milo can sit in.
//
// A connector is one place messages come from and answers go to. The list is
// deliberately generic — name, state, one line of summary — because the page
// lists them side by side; each connector's own settings stay in its detail.
import { z } from "zod";
import { feishuConfigPatchSchema, feishuConfigSchema, larkUserTokenSchema } from "./feishu.ts";

export const CONNECTOR_IDS = ["feishu"] as const;
export const connectorIdSchema = z.enum(CONNECTOR_IDS);
export type ConnectorId = z.infer<typeof connectorIdSchema>;

/** `off` and `error` are the only states that need attention; the rest are informational. */
export const connectorStateSchema = z.enum(["off", "connecting", "online", "error"]);
export type ConnectorState = z.infer<typeof connectorStateSchema>;

/** One row in the library. */
export const connectorSummarySchema = z.object({
	id: connectorIdSchema,
	/** What the connector talks to, for the card title. */
	name: z.string(),
	/** One sentence: what it does, shown under the title. */
	description: z.string(),
	state: connectorStateSchema,
	/** Why it is in that state, when the connector knows. */
	message: z.string().optional(),
	configured: z.boolean(),
	enabled: z.boolean(),
	/** A short status line: bot name, bound chats, last error. */
	detail: z.string().optional(),
});
export type ConnectorSummary = z.infer<typeof connectorSummarySchema>;

export const connectorListSchema = z.object({ connectors: z.array(connectorSummarySchema) });
export type ConnectorList = z.infer<typeof connectorListSchema>;

/** What the detail panel renders: the summary plus the connector's own settings. */
export const feishuConnectorDetailSchema = z.object({
	id: z.literal("feishu"),
	summary: connectorSummarySchema,
	config: feishuConfigSchema,
	bindings: z.array(
		z.object({
			bindingKey: z.string(),
			chatId: z.string(),
			chatName: z.string().optional(),
			threadId: z.string().optional(),
			sessionId: z.string(),
			sessionTitle: z.string().optional(),
			running: z.boolean(),
			messages: z.number(),
			updatedAt: z.number(),
			lastText: z.string().optional(),
		}),
	),
	log: z.array(z.object({ at: z.number(), level: z.enum(["info", "warn", "error"]), text: z.string() })),
	/** The lark MCP server's user identity: present, when it expires, whether it needs renewing. */
	userToken: larkUserTokenSchema,
});
export type FeishuConnectorDetail = z.infer<typeof feishuConnectorDetailSchema>;

/** Every connector's detail is tagged, so the page can switch on the id. */
export const connectorDetailSchema = z.discriminatedUnion("id", [feishuConnectorDetailSchema]);
export type ConnectorDetail = z.infer<typeof connectorDetailSchema>;

/**
 * A patch is connector-specific, so the route hands the raw body over and the
 * connector validates it with its own schema: this is the trust boundary.
 */
export const connectorPatchRequestSchema = z.object({ patch: z.unknown() });
export type ConnectorPatchRequest = z.infer<typeof connectorPatchRequestSchema>;

export const connectorToggleRequestSchema = z.object({ enabled: z.boolean() });
export type ConnectorToggleRequest = z.infer<typeof connectorToggleRequestSchema>;

/** The test message every connector can send: an address in its own vocabulary. */
export const connectorTestRequestSchema = z.object({ target: z.string().trim().min(1).max(256) });
export type ConnectorTestRequest = z.infer<typeof connectorTestRequestSchema>;

export const CONNECTOR_PATCH_SCHEMAS = {
	feishu: feishuConfigPatchSchema,
} as const satisfies Record<ConnectorId, z.ZodType>;

