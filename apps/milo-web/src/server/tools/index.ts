// Composition layer for every kernel extension the host contributes.
//
// Built-ins are providers too, so adding a capability means adding one entry,
// not editing session creation. Hosts can append providers (custom tools, MCP
// servers, a second browser) through SessionHostOptions.
import {
	createCodemodeExtension,
	createMcpExtension,
	type InlineExtension,
	type McpServerConfig,
	type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { createApprovalExtension } from "../approvals.ts";
import { createTasksExtension } from "../tasks/index.ts";
import { createAutomationRunExtension } from "./automation.ts";
import { createBrowserToolsFromEnv } from "./browser.ts";
import { createBrowserContextExtension } from "./browser-context.ts";
import { createPreviewExtension } from "./preview.ts";
import { createHostToolSearchExtension } from "./tool-search.ts";
import type { HostExtensionProvider, HostToolContext } from "./types.ts";

/** The capabilities Milo ships with, in load order. */
export const CORE_EXTENSION_PROVIDERS: readonly HostExtensionProvider[] = [
	{ name: "codemode", create: () => createCodemodeExtension() },
	{ name: "tool-search", create: () => createHostToolSearchExtension() },
	{ name: "mcp", create: () => createMcpExtension() },
	{ name: "browser", create: () => createBrowserToolsFromEnv() },
	{ name: "browser-context", create: (context) => createBrowserContextExtension(context.browserContext) },
	{ name: "preview", create: () => createPreviewExtension() },
	{ name: "automation-run", create: (context) => (context.runContext ? createAutomationRunExtension(context.runContext) : null) },
	{ name: "approval", create: (context) => createApprovalExtension(context.approvals) },
	{ name: "tasks", create: (context) => createTasksExtension(context.tasks) },
];

/**
 * Build the inline extensions for one session. Providers that return null are
 * omitted entirely: a capability that cannot run must not declare tools.
 */
export function createHostExtensions(
	context: HostToolContext,
	providers: readonly HostExtensionProvider[] = [],
): InlineExtension[] {
	const extensions: InlineExtension[] = [];
	for (const provider of [...CORE_EXTENSION_PROVIDERS, ...providers]) {
		const extension = provider.create(context);
		if (extension) extensions.push(withProviderName(provider.name, extension));
	}
	return extensions;
}

/**
 * A bare factory carries no name, so the loader would report it as `<inline:3>`. The
 * provider's id is the name errors and the library should show.
 */
function withProviderName(name: string, extension: InlineExtension): InlineExtension {
	return typeof extension === "function" ? { name, factory: extension } : extension;
}

/** A provider for host-defined tools, for example tools a desktop build injects. */
export function createCustomToolsProvider(
	name: string,
	tools: readonly ToolDefinition[],
): HostExtensionProvider {
	return {
		name,
		create: () =>
			tools.length === 0
				? null
				: {
						name,
						factory(pi) {
							for (const tool of tools) pi.registerTool(tool);
						},
					},
	};
}

/** One MCP server a host build wants registered without editing mcp.json. */
export interface HostMcpServer {
	name: string;
	config: McpServerConfig;
}

/**
 * A provider for MCP servers defined in code rather than mcp.json. The built-in
 * MCP extension owns the connections; registering here only adds the servers.
 */
export function createMcpServersProvider(
	name: string,
	servers: readonly HostMcpServer[],
): HostExtensionProvider {
	return {
		name,
		create: () =>
			servers.length === 0
				? null
				: {
						name,
						factory(pi) {
							for (const server of servers) pi.registerMcpServer(server.name, server.config);
						},
					},
	};
}
