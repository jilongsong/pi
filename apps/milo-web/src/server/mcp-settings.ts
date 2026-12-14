// MCP servers as the settings page manages them: the two `mcp.json` files, the
// probe, and the browser sign-in.
//
// Reads and writes go through the kernel's own config module, so the page sees
// exactly what a session loads and a write keeps everything the form does not
// know about (oauth, timeout, protocol, toolExposure). The page only names the
// fields it can show; anything else would drift from the session.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	addMcpServerConfig,
	CONFIG_DIR_NAME,
	getAgentDir,
	type LoadedMcpConfig,
	loadMcpConfig,
	type McpServerConfig,
	type McpServerEntry,
	probeMcpServer,
	removeMcpServerConfig,
	signInMcpServerStandalone,
	updateMcpServerConfig,
	usesMcpOAuth,
} from "@earendil-works/pi-coding-agent";
import { mcpNamespace, validateMcpServerConfig } from "@earendil-works/pi-mcp";
import type {
	McpExposure,
	McpLoginResponse,
	McpLoginResult,
	McpProbeResponse,
	McpServer,
	McpServerInput,
	McpServerPatch,
	McpSettingsResponse,
	McpTool,
} from "../contract/mcp.ts";
import type { SessionHost } from "./session-host.ts";

/** A sign-in in progress: the page polls its result and may paste the redirect URL. */
type PendingLogin = {
	id: string;
	status: "pending" | "signed-in" | "failed" | "cancelled";
	message?: string;
	authorizationUrl?: string;
	/** Resolves the "paste the redirect URL" prompt the loopback flow races against. */
	paste?: (url: string | undefined) => void;
	cancel: AbortController;
};

export type McpSettingsDeps = {
	host: SessionHost;
	/** Called after a change the page should refresh. */
	onChange?: () => void;
};

export class McpSettings {
	readonly #deps: McpSettingsDeps;
	readonly #logins = new Map<string, PendingLogin>();

	constructor(deps: McpSettingsDeps) {
		this.#deps = deps;
	}

	/**
	 * The list plus the tool names the open session has registered, so a row can
	 * show what the server actually offers. Tools come from the session, not from a
	 * fresh connection: no process is started to render the page, and what it shows
	 * is exactly what the model can reach right now.
	 */
	async describe(): Promise<McpSettingsResponse> {
		const settings = this.list();
		const tools = await this.#toolsByServer();
		return {
			...settings,
			servers: settings.servers.map((server) => ({ ...server, tools: tools.get(server.name) ?? [] })),
		};
	}

	/** The merged view a session would load, plus what the page needs to explain itself. */
	list(): McpSettingsResponse {
		const { loaded, projectPath } = this.#load();
		return {
			servers: loaded.servers.map(toServer),
			errors: loaded.errors,
			globalPath: this.#globalPath(),
			project: {
				path: projectPath,
				trusted: this.#trusted(),
				exists: existsSync(projectPath),
			},
		};
	}

	add(input: McpServerInput): McpSettingsResponse {
		if (this.#find(input.name)) throw new Error(`已经有一个叫 ${input.name} 的 MCP 服务器。`);
		if (input.scope === "project") this.#requireTrust();
		const path = input.scope === "project" ? this.#projectPath() : this.#globalPath();
		addMcpServerConfig(path, input.name, entryFrom(input.name, undefined, input));
		this.#changed();
		return this.list();
	}

	update(name: string, patch: McpServerPatch): McpSettingsResponse {
		const entry = this.#requireServer(name);
		const stateFile = entry.override ?? entry.source;
		if (stateFile === this.#projectPath()) this.#requireTrust();

		// `enabled` and `exposure` belong to the file that decides them: a project
		// override wins over the global entry, exactly as a session resolves it.
		if (patch.enabled !== undefined || patch.exposure !== undefined) {
			updateMcpServerConfig(
				stateFile,
				name,
				{
					...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
					...(patch.exposure === undefined ? {} : { exposure: patch.exposure }),
				},
				{ override: entry.override !== undefined },
			);
		}

		// The transport lives in the defining file, even when a project overrides
		// the entry: the override file may not carry a command or a URL.
		const describesTransport =
			patch.transport !== undefined ||
			patch.command !== undefined ||
			patch.args !== undefined ||
			patch.env !== undefined ||
			patch.cwd !== undefined ||
			patch.url !== undefined ||
			patch.headers !== undefined ||
			patch.description !== undefined;
		if (describesTransport) {
			if (entry.source === this.#projectPath()) this.#requireTrust();
			const raw = readEntry(entry.source, name);
			addMcpServerConfig(entry.source, name, entryFrom(name, raw, patch));
		}

		this.#changed();
		return this.list();
	}

	/** Removes the server from the file that defines it and from a project override. */
	remove(name: string): McpSettingsResponse {
		const entry = this.#requireServer(name);
		if (entry.override !== undefined) removeMcpServerConfig(entry.override, name);
		if (entry.source === this.#projectPath()) this.#requireTrust();
		removeMcpServerConfig(entry.source, name);
		this.#changed();
		return this.list();
	}

	/** Connect once and report tools or the failure; no session is involved. */
	async probe(name: string): Promise<McpProbeResponse> {
		const entry = this.#requireServer(name);
		const result = await probeMcpServer({ entry, cwd: this.#cwd() });
		if (result.kind === "ok") {
			return {
				kind: "ok",
				tools: result.tools,
				resources: result.resources,
				durationMs: result.durationMs,
				...(result.serverName === undefined ? {} : { serverName: result.serverName }),
				...(result.serverVersion === undefined ? {} : { serverVersion: result.serverVersion }),
			};
		}
		return { kind: result.kind, tools: [], resources: false, durationMs: 0, message: result.message };
	}

	/**
	 * Start the browser sign-in. The flow continues in the background: the page
	 * polls `loginResult`, which carries the authorization URL once the server
	 * answers and the outcome once the browser comes back.
	 */
	startLogin(name: string): McpLoginResponse {
		const entry = this.#requireServer(name);
		if (!usesMcpOAuth(entry.config)) {
			throw new Error(`MCP 服务器 ${name} 不使用 OAuth：只有没有 Authorization 头的 HTTP 服务器才会用。`);
		}
		const login: PendingLogin = { id: randomUUID(), status: "pending", cancel: new AbortController() };
		this.#logins.set(login.id, login);

		void signInMcpServerStandalone({
			name,
			config: entry.config,
			signal: login.cancel.signal,
			prompt: {
				showAuthorizationUrl: (url) => {
					login.authorizationUrl = url.href;
				},
				promptForRedirectUrl: (signal) =>
					new Promise<string | undefined>((resolve) => {
						login.paste = resolve;
						signal.addEventListener("abort", () => resolve(undefined), { once: true });
					}),
			},
		})
			.then(() => {
				login.status = "signed-in";
			})
			.catch((error: unknown) => {
				login.status = login.cancel.signal.aborted ? "cancelled" : "failed";
				login.message = error instanceof Error ? error.message : String(error);
			})
			.finally(() => {
				login.paste = undefined;
				this.#changed();
			});

		return { loginId: login.id };
	}

	/** The redirect URL the user pasted, for when the loopback callback is unreachable. */
	submitRedirect(loginId: string, url: string): boolean {
		const login = this.#logins.get(loginId);
		if (!login?.paste) return false;
		const paste = login.paste;
		login.paste = undefined;
		paste(url);
		return true;
	}

	loginResult(loginId: string): McpLoginResult {
		const login = this.#logins.get(loginId);
		if (!login) return { status: "cancelled", message: "登录已结束。" };
		if (login.status !== "pending") this.#logins.delete(loginId);
		return {
			status: login.status,
			...(login.message === undefined ? {} : { message: login.message }),
			...(login.authorizationUrl === undefined ? {} : { authorizationUrl: login.authorizationUrl }),
		};
	}

	cancelLogin(loginId: string): boolean {
		const login = this.#logins.get(loginId);
		if (!login) return false;
		login.cancel.abort();
		login.paste?.(undefined);
		return true;
	}

	/** Registered MCP tools of the open session, grouped by the server that defines them. */
	async #toolsByServer(): Promise<Map<string, McpTool[]>> {
		const byServer = new Map<string, McpTool[]>();
		const sessionId = this.#deps.host.currentId;
		if (!sessionId) return byServer;
		// A tool's namespace is `mcp__<server>` with `-` written as `_`; map it back.
		const names = new Map<string, string>();
		for (const entry of this.#load().loaded.servers) names.set(mcpNamespace(entry.name), entry.name);
		let tools: Awaited<ReturnType<SessionHost["tools"]>>;
		try {
			tools = await this.#deps.host.tools(sessionId);
		} catch {
			// No session to ask: the page shows "not connected here yet" instead.
			return byServer;
		}
		for (const tool of tools) {
			const namespace = tool.namespace;
			if (namespace === undefined || !tool.name.startsWith("mcp__")) continue;
			const server = names.get(namespace);
			if (server === undefined) continue;
			const prefix = `${namespace}__`;
			if (!tool.name.startsWith(prefix)) continue;
			const list = byServer.get(server) ?? [];
			list.push({
				name: tool.name.slice(prefix.length),
				...(tool.description ? { description: truncateDescription(tool.description) } : {}),
			});
			byServer.set(server, list);
		}
		for (const list of byServer.values()) list.sort((left, right) => left.name.localeCompare(right.name));
		return byServer;
	}

	#load(): { loaded: LoadedMcpConfig; projectPath: string } {
		const cwd = this.#cwd();
		return {
			projectPath: join(cwd, CONFIG_DIR_NAME, "mcp.json"),
			loaded: loadMcpConfig({ agentDir: getAgentDir(), cwd, projectTrusted: this.#trusted() }),
		};
	}

	#find(name: string): McpServerEntry | undefined {
		return this.#load().loaded.servers.find((entry) => entry.name === name);
	}

	#requireServer(name: string): McpServerEntry {
		const entry = this.#find(name);
		if (!entry) throw new Error(`找不到 MCP 服务器 ${name}。`);
		return entry;
	}

	/** The project the page is looking at: its open session's workspace. */
	#cwd(): string {
		return this.#deps.host.activeCwd;
	}

	#globalPath(): string {
		return join(getAgentDir(), "mcp.json");
	}

	#projectPath(): string {
		return join(this.#cwd(), CONFIG_DIR_NAME, "mcp.json");
	}

	#trusted(): boolean {
		return this.#deps.host.trustDecision(this.#cwd()) === true;
	}

	#requireTrust(): void {
		if (this.#trusted()) return;
		throw new Error("这个项目还没被信任，项目级 MCP 配置不会加载，也不能修改。先在页面上信任这个项目。");
	}

	#changed(): void {
		this.#deps.onChange?.();
	}
}

/** A server's tool description can be thousands of characters; the page shows a few lines. */
const MAX_TOOL_DESCRIPTION = 600;

function truncateDescription(description: string): string {
	const text = description.trim();
	return text.length <= MAX_TOOL_DESCRIPTION ? text : `${text.slice(0, MAX_TOOL_DESCRIPTION - 1).trimEnd()}…`;
}

function toServer(entry: McpServerEntry): McpServer {
	return {
		name: entry.name,
		scope: entry.override !== undefined ? "project" : entry.scope === "project" ? "project" : "global",
		source: entry.override ?? entry.source,
		override: entry.override !== undefined,
		// Filled in by `describe()` from the open session; the config alone knows no tools.
		tools: [],
		...fieldsOf(entry.config),
	};
}

/** The editable fields of a validated config, as the form shows them. */
function fieldsOf(config: McpServerConfig): Omit<McpServerInput, "name" | "scope"> {
	const shared = {
		enabled: config.enabled !== false,
		exposure: (config.exposure ?? "codemode") as McpExposure,
		...(config.description === undefined ? {} : { description: config.description }),
	};
	if ("url" in config) {
		return {
			transport: "http",
			url: config.url,
			...(config.headers === undefined ? {} : { headers: config.headers }),
			...shared,
		};
	}
	return {
		transport: "stdio",
		command: config.command,
		...(config.args === undefined ? {} : { args: config.args }),
		...(config.env === undefined ? {} : { env: config.env }),
		...(config.cwd === undefined ? {} : { cwd: config.cwd }),
		...shared,
	};
}

/** The existing entry from its own file, or undefined when the file does not define it. */
function readEntry(path: string, name: string): Record<string, unknown> | undefined {
	if (!existsSync(path)) return undefined;
	try {
		const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
		if (typeof parsed !== "object" || parsed === null) return undefined;
		const servers = (parsed as { mcpServers?: unknown }).mcpServers;
		if (typeof servers !== "object" || servers === null) return undefined;
		const entry = (servers as Record<string, unknown>)[name];
		return typeof entry === "object" && entry !== null ? (entry as Record<string, unknown>) : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Build the `mcpServers` entry from the fields the form sent, keeping every key it
 * did not mention. Defaults are removed again (`enabled: true`,
 * `exposure: "codemode"`), so a plain server stays a plain server in the file.
 */
function entryFrom(
	name: string,
	existing: Record<string, unknown> | undefined,
	fields: McpServerPatch,
): McpServerConfig {
	const entry: Record<string, unknown> = { ...existing };

	// A transport switch replaces the other transport's keys instead of leaving them
	// behind, which the next read would report as a conflict.
	if (fields.transport !== undefined) {
		for (const key of ["command", "args", "env", "cwd", "url", "headers"]) delete entry[key];
	}
	const transport = fields.transport ?? (entry.url !== undefined ? "http" : entry.command !== undefined ? "stdio" : undefined);
	if (transport === "http") {
		if (fields.url !== undefined) entry.url = fields.url;
		if (fields.headers !== undefined) {
			if (Object.keys(fields.headers).length === 0) delete entry.headers;
			else entry.headers = fields.headers;
		}
		if (entry.url === undefined) throw new Error("HTTP 服务器需要 URL。");
	} else if (transport === "stdio") {
		if (fields.command !== undefined) entry.command = fields.command;
		if (fields.args !== undefined) {
			if (fields.args.length === 0) delete entry.args;
			else entry.args = fields.args;
		}
		if (fields.env !== undefined) {
			if (Object.keys(fields.env).length === 0) delete entry.env;
			else entry.env = fields.env;
		}
		if (fields.cwd !== undefined) {
			if (fields.cwd === "") delete entry.cwd;
			else entry.cwd = fields.cwd;
		}
		if (entry.command === undefined) throw new Error("stdio 服务器需要启动命令。");
	} else {
		throw new Error("请选择 stdio 或 HTTP 传输方式。");
	}

	if (fields.enabled !== undefined) {
		if (fields.enabled) delete entry.enabled;
		else entry.enabled = false;
	}
	if (fields.exposure !== undefined) {
		if (fields.exposure === "codemode") delete entry.exposure;
		else entry.exposure = fields.exposure;
	}
	if (fields.description !== undefined) {
		if (fields.description === "") delete entry.description;
		else entry.description = fields.description;
	}

	const validated = validateMcpServerConfig(name, entry);
	if (validated.kind === "invalid") throw new Error(validated.error);
	// The validator keeps the keys it does not know, which is the point: those are
	// the session's own settings (oauth, timeout, protocol, toolExposure).
	return validated.config as McpServerConfig;
}
