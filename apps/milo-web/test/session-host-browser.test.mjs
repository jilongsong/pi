// End-to-end host test: a real AgentSession starts with the allowlist and can
// expand it through the host tool_search.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SessionHost } from "../src/server/session-host.ts";

test("SessionHost starts with the allowlist and loads extras through tool_search", async () => {
	const cwd = mkdtempSync(join(tmpdir(), "milo-browser-host-"));
	const previous = {
		bridge: process.env.AGENT_BROWSER_BRIDGE,
		token: process.env.AGENT_BROWSER_TOKEN,
	};
	process.env.AGENT_BROWSER_BRIDGE = "http://127.0.0.1:1";
	process.env.AGENT_BROWSER_TOKEN = "token";
	const host = new SessionHost();
	try {
		await host.init(cwd);
		const current = host.currentId;
		assert.ok(current);
		const hosted = await host.ensure(current);
		const tools = await host.tools(current);
		const active = new Set(tools.filter((tool) => tool.active).map((tool) => tool.name));
		assert.equal(active.has("tool_search"), true);
		assert.equal(active.has("browser_screenshot"), true);
		assert.equal(active.has("browser_read"), true);
		assert.equal(active.has("browser_evaluate"), false);
		assert.ok(tools.filter((tool) => tool.name.startsWith("browser_")).length >= 20);

		const search = hosted.session.getToolDefinition("tool_search");
		assert.ok(search);
		const result = await search.execute("call", { query: "browser evaluate" }, undefined);
		assert.equal(result.isError, undefined);
		const after = await host.tools(current);
		assert.equal(after.find((tool) => tool.name === "browser_evaluate")?.active, true);
	} finally {
		await host.dispose();
		if (previous.bridge === undefined) delete process.env.AGENT_BROWSER_BRIDGE;
		else process.env.AGENT_BROWSER_BRIDGE = previous.bridge;
		if (previous.token === undefined) delete process.env.AGENT_BROWSER_TOKEN;
		else process.env.AGENT_BROWSER_TOKEN = previous.token;
		rmSync(cwd, { recursive: true, force: true });
	}
});
