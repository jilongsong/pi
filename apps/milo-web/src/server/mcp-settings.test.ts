// MCP settings: the two config files, the project override, and the trust gate.
// The kernel's loader is the reader, so these tests assert what a session would
// load, not an intermediate shape this file invented.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import type { ToolInfo } from "../contract/api.ts";
import { McpSettings } from "./mcp-settings.ts";
import type { SessionHost } from "./session-host.ts";

const root = mkdtempSync(join(tmpdir(), "milo-mcp-"));
/** The stdio server the probe tests connect to; it answers `initialize` and `tools/list`. */
const FIXTURE = join(import.meta.dirname, "../../test/fixtures/mcp-stdio-server.mjs");
const project = join(root, "project");
const agentDir = join(root, "agent");

after(() => rmSync(root, { recursive: true, force: true }));

beforeEach(() => {
	rmSync(project, { recursive: true, force: true });
	rmSync(agentDir, { recursive: true, force: true });
	mkdirSync(project, { recursive: true });
	mkdirSync(agentDir, { recursive: true });
	// The store resolves the agent directory at call time, so this is enough.
	process.env.MILO_CODING_AGENT_DIR = agentDir;
});

/** Only `activeCwd`, `trustDecision`, `currentId` and `tools` are read by the service. */
function fakeHost(trusted: boolean, tools: ToolInfo[] = []): SessionHost {
	return {
		activeCwd: project,
		trustDecision: () => (trusted ? true : null),
		currentId: "session-1",
		tools: async () => tools,
	} as unknown as SessionHost;
}

function toolInfo(name: string, namespace?: string, description?: string): ToolInfo {
	return {
		name,
		active: true,
		...(namespace === undefined ? {} : { namespace }),
		...(description === undefined ? {} : { description }),
	};
}

function settings(trusted = false): McpSettings {
	return new McpSettings({ host: fakeHost(trusted) });
}

const stdio = {
	name: "filesystem",
	scope: "global" as const,
	transport: "stdio" as const,
	command: "npx",
	args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
	enabled: true,
	exposure: "codemode" as const,
};

function globalFile(): Record<string, unknown> {
	return JSON.parse(readFileSync(join(agentDir, "mcp.json"), "utf8")) as Record<string, unknown>;
}

function projectFile(): Record<string, unknown> {
	return JSON.parse(readFileSync(join(project, ".milo", "mcp.json"), "utf8")) as Record<string, unknown>;
}

function writeProjectFile(servers: Record<string, unknown>): void {
	mkdirSync(join(project, ".milo"), { recursive: true });
	writeFileSync(join(project, ".milo", "mcp.json"), JSON.stringify({ mcpServers: servers }, null, 2));
}

describe("creating", () => {
	it("writes a global stdio server and reads it back", () => {
		const service = settings();
		const listed = service.add(stdio);
		assert.equal(listed.servers.length, 1);
		assert.equal(listed.servers[0]?.name, "filesystem");
		assert.equal(listed.servers[0]?.scope, "global");
		assert.equal(listed.servers[0]?.command, "npx");
		assert.deepEqual(listed.servers[0]?.args, ["-y", "@modelcontextprotocol/server-filesystem", "."]);
		// Defaults are not written: a plain entry stays plain in the file.
		assert.deepEqual(globalFile(), {
			mcpServers: { filesystem: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "."] } },
		});
	});

	it("writes an HTTP server with headers and a non-default exposure", () => {
		const service = settings();
		service.add({
			name: "docs",
			scope: "global",
			transport: "http",
			url: "https://example.com/mcp",
			headers: { Authorization: "Bearer ${DOCS_TOKEN}" },
			enabled: true,
			exposure: "deferred",
		});
		const servers = (globalFile() as { mcpServers: Record<string, Record<string, unknown>> }).mcpServers;
		assert.equal(servers.docs?.url, "https://example.com/mcp");
		assert.equal(servers.docs?.exposure, "deferred");
		assert.deepEqual(servers.docs?.headers, { Authorization: "Bearer ${DOCS_TOKEN}" });
	});

	it("refuses a second server with the same name", () => {
		const service = settings();
		service.add(stdio);
		assert.throws(() => service.add(stdio), /已经有一个叫 filesystem/);
	});

	it("rejects an invalid server", () => {
		const service = settings();
		// The route rejects the name first (in Chinese); the service falls through to
		// the kernel's validator, which is the authority on what a name may be.
		assert.throws(() => service.add({ ...stdio, name: "bad name" }), /invalid server name/);
	});

	it("refuses a project server while the project is untrusted", () => {
		const service = settings(false);
		assert.throws(() => service.add({ ...stdio, scope: "project" }), /还没被信任/);
	});
});

describe("editing", () => {
	it("changes enabled and exposure without touching the transport", () => {
		const service = settings();
		service.add(stdio);
		service.update("filesystem", { enabled: false, exposure: "direct" });
		const server = (globalFile() as { mcpServers: Record<string, Record<string, unknown>> }).mcpServers.filesystem;
		assert.equal(server?.enabled, false);
		assert.equal(server?.exposure, "direct");
		assert.equal(server?.command, "npx");
		// Turning it back on removes the key, so the file keeps no dead defaults.
		service.update("filesystem", { enabled: true, exposure: "codemode" });
		const clean = (globalFile() as { mcpServers: Record<string, Record<string, unknown>> }).mcpServers.filesystem;
		assert.equal("enabled" in (clean ?? {}), false);
		assert.equal("exposure" in (clean ?? {}), false);
	});

	it("keeps keys the form does not show", () => {
		mkdirSync(agentDir, { recursive: true });
		writeFileSync(
			join(agentDir, "mcp.json"),
			JSON.stringify({
				mcpServers: {
					docs: {
						url: "https://example.com/mcp",
						timeout: 12_000,
						protocol: "2026-07-28",
						oauth: { scope: "read" },
						toolExposure: { search: "hidden" },
					},
				},
			}),
		);
		const service = settings();
		service.update("docs", { url: "https://example.com/mcp2", exposure: "direct" });
		const server = (globalFile() as { mcpServers: Record<string, Record<string, unknown>> }).mcpServers.docs;
		assert.equal(server?.url, "https://example.com/mcp2");
		assert.equal(server?.timeout, 12_000);
		assert.equal(server?.protocol, "2026-07-28");
		assert.deepEqual(server?.oauth, { scope: "read" });
		assert.equal(server?.toolExposure === undefined, false);
	});

	it("switching transport drops the other transport's keys", () => {
		const service = settings();
		service.add(stdio);
		service.update("filesystem", { transport: "http", url: "https://example.com/mcp" });
		const server = (globalFile() as { mcpServers: Record<string, Record<string, unknown>> }).mcpServers.filesystem;
		assert.equal(server?.url, "https://example.com/mcp");
		assert.equal("command" in (server ?? {}), false);
		assert.equal("args" in (server ?? {}), false);
	});
});

describe("project overrides", () => {
	it("edits the override for state and the global file for the transport", () => {
		const service = settings(true);
		service.add(stdio);
		writeProjectFile({ filesystem: { enabled: false } });

		const listed = service.list();
		const server = listed.servers[0];
		assert.equal(server?.override, true);
		assert.equal(server?.scope, "project");
		assert.equal(server?.enabled, false);
		assert.equal(server?.command, "npx");

		// State goes to the file that decides it. An override keeps default values
		// spelled out: without `enabled: true` it would not override a global `false`.
		service.update("filesystem", { enabled: true });
		assert.deepEqual((projectFile() as { mcpServers: Record<string, unknown> }).mcpServers, {
			filesystem: { enabled: true },
		});

		// The transport goes to the defining file, even though the project overrides it.
		service.update("filesystem", { command: "uvx" });
		const global = (globalFile() as { mcpServers: Record<string, Record<string, unknown>> }).mcpServers;
		assert.equal(global.filesystem?.command, "uvx");
		assert.equal(global.filesystem?.enabled, undefined);
	});

	it("ignores an untrusted project file, and edits the global one instead", () => {
		const service = settings(false);
		service.add(stdio);
		writeProjectFile({ filesystem: { enabled: false } });

		// The project file is not read, so the page shows the global state and edits it.
		const listed = service.list();
		assert.equal(listed.project.trusted, false);
		assert.equal(listed.servers[0]?.override, false);
		assert.equal(listed.servers[0]?.enabled, true);

		service.update("filesystem", { enabled: false });
		const global = (globalFile() as { mcpServers: Record<string, Record<string, unknown>> }).mcpServers;
		assert.equal(global.filesystem?.enabled, false);
		// The untrusted file stays exactly as it was: we do not touch what we cannot read.
		assert.deepEqual((projectFile() as { mcpServers: Record<string, unknown> }).mcpServers, {
			filesystem: { enabled: false },
		});
	});
});

describe("removing", () => {
	it("removes the server and its project override", () => {
		const service = settings(true);
		service.add(stdio);
		writeProjectFile({ filesystem: { enabled: false } });
		const listed = service.remove("filesystem");
		assert.equal(listed.servers.length, 0);
		assert.deepEqual((globalFile() as { mcpServers: Record<string, unknown> }).mcpServers, {});
		assert.deepEqual((projectFile() as { mcpServers: Record<string, unknown> }).mcpServers, {});
	});

	it("reports an unknown server", () => {
		assert.throws(() => settings().remove("nope"), /找不到 MCP 服务器 nope/);
	});
});

describe("tool lists", () => {
	it("groups the session's registered MCP tools by server", async () => {
		const service = new McpSettings({
			host: fakeHost(true, [
				toolInfo("mcp__filesystem__read_text", "mcp__filesystem", "Read a file."),
				toolInfo("mcp__filesystem__list", "mcp__filesystem", "List a directory."),
				toolInfo("mcp__my_server__ping", "mcp__my_server"),
				toolInfo("read"),
				toolInfo("list_mcp_resources"),
			]),
		});
		service.add(stdio);
		service.add({ ...stdio, name: "my-server" });
		const listed = await service.describe();
		const byName = new Map(listed.servers.map((server) => [server.name, server.tools]));
		// Sorted, prefix stripped, and `-` in a name matches the `_` in its namespace.
		assert.deepEqual(byName.get("filesystem"), [
			{ name: "list", description: "List a directory." },
			{ name: "read_text", description: "Read a file." },
		]);
		assert.deepEqual(byName.get("my-server"), [{ name: "ping" }]);
	});

	it("reports no tools when there is no session to ask", async () => {
		const service = new McpSettings({
			host: { activeCwd: project, trustDecision: () => true, currentId: null } as unknown as SessionHost,
		});
		service.add(stdio);
		assert.deepEqual((await service.describe()).servers[0]?.tools, []);
	});
});

describe("probing", () => {
	it("reports the tools of a working stdio server", async () => {
		const service = settings();
		service.add({
			name: "fixture",
			scope: "global",
			transport: "stdio",
			command: process.execPath,
			args: [FIXTURE],
			enabled: true,
			exposure: "codemode",
		});
		const result = await service.probe("fixture");
		assert.equal(result.kind, "ok");
		assert.equal(result.serverName, "fixture");
		assert.deepEqual(
			result.tools.map((tool) => tool.name),
			["echo"],
		);
		assert.equal(result.tools[0]?.readOnly, true);
		assert.equal(result.resources, false);
	});

	it("reports a command that cannot start", async () => {
		const service = settings();
		service.add({
			name: "broken",
			scope: "global",
			transport: "stdio",
			command: join(root, "does-not-exist"),
			enabled: true,
			exposure: "codemode",
		});
		const result = await service.probe("broken");
		assert.equal(result.kind, "error");
		assert.ok((result.message ?? "").length > 0);
	});
});

describe("sign-in", () => {
	it("refuses a stdio server", () => {
		const service = settings();
		service.add(stdio);
		assert.throws(() => service.startLogin("filesystem"), /不使用 OAuth/);
	});

	it("refuses an HTTP server with an Authorization header", () => {
		const service = settings();
		service.add({
			name: "docs",
			scope: "global",
			transport: "http",
			url: "https://example.com/mcp",
			headers: { Authorization: "Bearer token" },
			enabled: true,
			exposure: "codemode",
		});
		assert.throws(() => service.startLogin("docs"), /不使用 OAuth/);
	});
});
