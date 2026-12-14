// Extensions as the library lists them: what the open session actually loaded,
// where each one came from, and what it registered.
//
// Read-only. Extensions are loaded when a session starts (settings, packages,
// project trust and discovery all decide what a session gets), so the page shows
// that session's view rather than rescanning directories and drifting from it.
import { z } from "zod";

/** Where an extension came from, in the order the page groups them. */
export const EXTENSION_KINDS = ["package", "local", "host", "builtin"] as const;
export type ExtensionKind = (typeof EXTENSION_KINDS)[number];

export const extensionSchema = z.object({
	/** Package name, directory name, or the name an inline extension declared. */
	name: z.string(),
	kind: z.enum(EXTENSION_KINDS),
	scope: z.enum(["user", "project", "temporary"]),
	/** Package source (`npm:…`, a git URL) or how discovery found the file. */
	source: z.string(),
	/** The file that was loaded; empty for a built-in. */
	path: z.string(),
	/** Tools the extension registered, whether or not they are active for the model. */
	tools: z.array(z.string()),
	/** Slash commands it registered. */
	commands: z.array(z.string()),
	/** Registered but unreachable: the host withdrew it (a replaced built-in). */
	hidden: z.boolean(),
	/** False when settings disable it; the file still exists. */
	enabled: z.boolean(),
	/** What flipping the switch writes: package filters, a path override, or nothing. */
	toggle: z.enum(["package", "path", "builtin", "none"]),
});
export type ExtensionInfo = z.infer<typeof extensionSchema>;

export const extensionDiagnosticSchema = z.object({
	level: z.enum(["warning", "error"]),
	message: z.string(),
	path: z.string().optional(),
});
export type ExtensionDiagnostic = z.infer<typeof extensionDiagnosticSchema>;

/**
 * `session` lists what a running session loaded (tools included); `declaration`
 * lists what settings and discovery resolve without running any code, which is
 * what the page can show when no session is open.
 */
export const EXTENSION_MODES = ["session", "declaration"] as const;
export type ExtensionMode = (typeof EXTENSION_MODES)[number];

export const extensionsResponseSchema = z.object({
	mode: z.enum(EXTENSION_MODES),
	extensions: z.array(extensionSchema),
	diagnostics: z.array(extensionDiagnosticSchema),
	/** The session the list was read from; null when no session is open. */
	sessionId: z.string().nullable(),
});
export type ExtensionsResponse = z.infer<typeof extensionsResponseSchema>;

/** One switch flip. The server re-resolves and rewrites settings from this. */
export const extensionToggleSchema = z.object({
	enabled: z.boolean(),
	kind: z.enum(EXTENSION_KINDS),
	scope: z.enum(["user", "project", "temporary"]),
	/** Package source when `kind` is `package`. */
	source: z.string(),
	/** The loaded file, or empty for a built-in. */
	path: z.string(),
	/** Built-in name when `kind` is `builtin`. */
	name: z.string(),
});
export type ExtensionToggle = z.infer<typeof extensionToggleSchema>;
