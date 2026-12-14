// MCP servers as the settings page edits them: the `mcpServers` entry flattened
// into the fields a form can show, plus the probe and sign-in results.
//
// The page never sends a raw `mcpServers` object: the server composes the entry
// and validates it with the kernel's schema, so a field the form does not know
// (oauth, timeout, protocol, toolExposure) survives an edit untouched.
import { z } from "zod";

/** `global` is the agent's `mcp.json`; `project` is `<cwd>/.milo/mcp.json`. */
export const mcpScopeSchema = z.enum(["global", "project"]);
export type McpScope = z.infer<typeof mcpScopeSchema>;

/** How a server's tools reach the model. Mirrors the kernel's exposure names. */
export const mcpExposureSchema = z.enum(["codemode", "deferred", "direct", "hidden"]);
export type McpExposure = z.infer<typeof mcpExposureSchema>;

export const mcpTransportSchema = z.enum(["stdio", "http"]);
export type McpTransport = z.infer<typeof mcpTransportSchema>;

/** Letters, digits, `_` and `-`: tool names and namespaces are built from these. */
export const mcpServerNameSchema = z
	.string()
	.trim()
	.min(1)
	.max(64)
	.regex(/^[A-Za-z0-9_-]+$/, "名字只能用字母、数字、_ 和 -");

/** One server, as the form shows it. Transport fields are optional per kind. */
export const mcpServerInputSchema = z.object({
	name: mcpServerNameSchema,
	/** Where to write a new server; an existing one keeps the file that defines it. */
	scope: mcpScopeSchema,
	transport: mcpTransportSchema,
	command: z.string().trim().min(1).optional(),
	args: z.array(z.string()).max(100).optional(),
	env: z.record(z.string(), z.string()).optional(),
	cwd: z.string().trim().min(1).optional(),
	url: z.string().trim().min(1).optional(),
	headers: z.record(z.string(), z.string()).optional(),
	enabled: z.boolean(),
	exposure: mcpExposureSchema,
	description: z.string().trim().max(200).optional(),
});
export type McpServerInput = z.infer<typeof mcpServerInputSchema>;

export const mcpServerPatchSchema = mcpServerInputSchema.omit({ name: true, scope: true }).partial();
export type McpServerPatch = z.infer<typeof mcpServerPatchSchema>;

/** One tool a server registered, as the page lists it. */
export const mcpToolSchema = z.object({
	name: z.string(),
	/** The server's own description of the tool, the same text the model reads. */
	description: z.string().optional(),
});
export type McpTool = z.infer<typeof mcpToolSchema>;

export const mcpServerSchema = mcpServerInputSchema.omit({ scope: true }).extend({
	/** The file that defines it, or the project file that overrides it. */
	scope: mcpScopeSchema,
	/** Absolute path of that file. */
	source: z.string(),
	/**
	 * True when the project file only overrides `enabled`/`exposure` of a global
	 * server; the transport fields then describe the global entry and are read-only.
	 */
	override: z.boolean(),
	/**
	 * The tools the page's session has registered for this server, without the
	 * `mcp__<server>__` prefix in their names. Empty until a session has loaded the
	 * server, which is what "not connected here yet" looks like.
	 */
	tools: z.array(mcpToolSchema),
});
export type McpServer = z.infer<typeof mcpServerSchema>;

export const mcpSettingsResponseSchema = z.object({
	servers: z.array(mcpServerSchema),
	/** Problems the kernel reports while reading the files, in its own words. */
	errors: z.array(z.string()),
	globalPath: z.string(),
	project: z.object({
		path: z.string(),
		/** Project MCP entries are only read while the project is trusted. */
		trusted: z.boolean(),
		exists: z.boolean(),
	}),
});
export type McpSettingsResponse = z.infer<typeof mcpSettingsResponseSchema>;

/** A probe: does the server answer, and what does it offer. */
export const mcpProbeResponseSchema = z.object({
	kind: z.enum(["ok", "needs-auth", "error"]),
	tools: z.array(z.object({ name: z.string(), description: z.string().optional(), readOnly: z.boolean().optional() })),
	resources: z.boolean(),
	serverName: z.string().optional(),
	serverVersion: z.string().optional(),
	durationMs: z.number(),
	/** Why it failed, or why it needs a sign-in. */
	message: z.string().optional(),
});
export type McpProbeResponse = z.infer<typeof mcpProbeResponseSchema>;

export const mcpLoginStatusSchema = z.enum(["pending", "signed-in", "failed", "cancelled"]);
export type McpLoginStatus = z.infer<typeof mcpLoginStatusSchema>;

export const mcpLoginResponseSchema = z.object({
	loginId: z.string(),
	/** The URL the user has to open; absent when stored credentials already authorized. */
	authorizationUrl: z.string().optional(),
});
export type McpLoginResponse = z.infer<typeof mcpLoginResponseSchema>;

export const mcpLoginResultSchema = z.object({
	status: mcpLoginStatusSchema,
	message: z.string().optional(),
	/** The page opens this once the authorization server answered. */
	authorizationUrl: z.string().optional(),
});

/** The redirect URL from the browser's address bar, when the loopback callback is unreachable. */
export const redirectUrlRequestSchema = z.object({ url: z.string().trim().min(1) });
export type McpLoginResult = z.infer<typeof mcpLoginResultSchema>;
