/**
 * Probe one MCP server without starting a session.
 *
 * A settings page has to answer "does this server work?" before it can be saved
 * with confidence, and it must answer with the same behaviour a session gets:
 * the same transport, the same stored OAuth credentials, the same retry and
 * stateless-revision handling. So the probe drives the session's own
 * `McpServerConnection` for one connect and closes it again, instead of opening
 * a second, subtly different code path.
 */

import type { McpServerConfig, McpServerEntry } from "./config.ts";
import { createDefaultTransport, McpOAuthCredentialStore, McpServerConnection } from "./runtime.ts";

/** Enough for an `npx` server that has to install first, short enough not to hang a settings page. */
const DEFAULT_PROBE_TIMEOUT_MS = 30_000;

/** One tool as the settings page lists it; the schema itself stays out of the wire format. */
export interface McpProbeTool {
	name: string;
	description?: string;
	/** From the server's `readOnlyHint`, when it declares one. */
	readOnly?: boolean;
}

export type McpProbeResult =
	| {
			kind: "ok";
			tools: McpProbeTool[];
			/** Whether the server offers resources, which the resource tools read on demand. */
			resources: boolean;
			/** What the server calls itself in `initialize`. */
			serverName?: string;
			serverVersion?: string;
			durationMs: number;
	  }
	/** The server answered 401 and stored credentials are missing or expired. */
	| { kind: "needs-auth"; message: string }
	| { kind: "error"; message: string };

export interface McpProbeOptions {
	/** Name and config of the server, as an `mcpServers` entry. */
	entry: Pick<McpServerEntry, "name"> & { config: McpServerConfig };
	/** Directory a stdio server starts in, and the root the probe announces. */
	cwd: string;
	timeoutMs?: number;
	/** Defaults to the credentials in the agent directory, so a signed-in server probes signed in. */
	credentials?: McpOAuthCredentialStore;
}

/**
 * Connect once, report what the server offers, and disconnect. Never throws:
 * every failure is a result the page can render.
 */
export async function probeMcpServer(options: McpProbeOptions): Promise<McpProbeResult> {
	const entry: McpServerEntry = { ...options.entry, source: "probe" };
	const connection = new McpServerConnection({
		entry,
		cwd: options.cwd,
		createTransport: createDefaultTransport,
		credentials: options.credentials ?? new McpOAuthCredentialStore(),
		onTools: () => {},
	});
	const started = Date.now();
	const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
	let timer: NodeJS.Timeout | undefined;
	try {
		const client = await Promise.race([
			connection.getClient(),
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(
					() => reject(new Error(`连接超时：超过 ${Math.round(timeoutMs / 1000)} 秒没有响应。`)),
					timeoutMs,
				);
			}),
		]);
		return {
			kind: "ok",
			tools: connection.tools.map((tool) => ({
				name: tool.name,
				...(tool.description === undefined ? {} : { description: tool.description }),
				...(tool.annotations?.readOnlyHint === undefined ? {} : { readOnly: tool.annotations.readOnlyHint }),
			})),
			resources: connection.hasResources,
			...(client.serverInfo?.name === undefined ? {} : { serverName: client.serverInfo.name }),
			...(client.serverInfo?.version === undefined ? {} : { serverVersion: client.serverInfo.version }),
			durationMs: Date.now() - started,
		};
	} catch (error) {
		if (connection.state === "needs-auth") {
			return { kind: "needs-auth", message: errorMessage(error) };
		}
		return { kind: "error", message: withTarget(entry, connection.error ?? errorMessage(error)) };
	} finally {
		if (timer) clearTimeout(timer);
		await connection.close();
	}
}

/**
 * Names the endpoint an HTTP failure came from. "status 404" alone does not say
 * whether the path is wrong or the server is missing a route it should have.
 *
 * `"url" in config` is how this codebase tells the two transport shapes of
 * `McpServerConfig` apart: the union comes from pi-mcp without a tag (`see
 * describeTransport` in index.ts), so the property is the only discriminant.
 */
function withTarget(entry: McpServerEntry, message: string): string {
	const { config } = entry;
	if (!("url" in config) || message.includes(config.url)) return message;
	return `${config.url}：${message}`;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
