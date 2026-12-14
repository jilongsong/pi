// Browser tool registration and result shaping, without Electron or a real bridge.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BrowserBridgeError } from "agent-browser/client";
import { createHostExtensions, createCustomToolsProvider, createMcpServersProvider } from "../src/server/tools/index.ts";
import { BrowserContextStore, createBrowserContextExtension } from "../src/server/tools/browser-context.ts";
import { registerBrowserTools } from "../src/server/tools/browser.ts";

function fakePi() {
	const tools = new Map();
	const mcpServers = new Map();
	return {
		tools,
		mcpServers,
		registerTool(tool) {
			tools.set(tool.name, tool);
		},
		registerMcpServer(name, config) {
			mcpServers.set(name, config);
		},
	};
}

function fakeBrowser(overrides = {}) {
	return {
		open: async () => ({ open: true, tabs: [], tabCount: 1, activeTabId: 1 }),
		snapshot: async () => ({
			url: "https://example.com",
			title: "Example",
			text: "hello",
			elements: [{ selector: "#go", tag: "button", text: "Go" }],
			truncated: false,
			scroll: { y: 0, height: 100 },
		}),
		read: async () => ({
			url: "https://example.com",
			title: "Example",
			blocks: [
				{ index: 0, tag: "h1", text: "Title", chars: 5, headingPath: [], anchor: null },
				{ index: 1, tag: "p", text: "Body text", chars: 9, headingPath: ["Title"], anchor: null },
			],
		}),
		click: async () => ({ ok: true, tag: "button", text: "Go", pageChanged: true, urlAfter: "https://example.com/next" }),
		screenshot: async () => ({ base64: "abc", width: 10, height: 20 }),
		...overrides,
	};
}

test("registers the browser namespace and core tools", () => {
	const pi = fakePi();
	registerBrowserTools(pi, fakeBrowser());
	for (const name of ["browser_open", "browser_snapshot", "browser_read", "browser_click", "browser_screenshot"]) {
		assert.ok(pi.tools.has(name), name);
	}
	const snapshot = pi.tools.get("browser_snapshot");
	assert.equal(snapshot.namespace.name, "browser");
	assert.equal(snapshot.executionMode, "sequential");
	assert.equal(snapshot.annotations.readOnlyHint, true);
	assert.equal(pi.tools.get("browser_evaluate").exposure, "deferred");
});

test("snapshot formats text and elements", async () => {
	const pi = fakePi();
	registerBrowserTools(pi, fakeBrowser());
	const result = await pi.tools.get("browser_snapshot").execute("call", {}, undefined);
	assert.equal(result.isError, undefined);
	assert.match(result.content[0].text, /hello/);
	assert.match(result.content[0].text, /#go/);
	assert.deepEqual(result.details, { url: "https://example.com", title: "Example", elementCount: 1 });
});

test("read ranks blocks through selectReadBlocks", async () => {
	const pi = fakePi();
	registerBrowserTools(pi, fakeBrowser());
	const result = await pi.tools.get("browser_read").execute("call", { query: "Body" }, undefined);
	assert.equal(result.isError, undefined);
	assert.match(result.content[0].text, /Body text/);
	assert.equal(result.details.mode, "query");
});

test("bridge failures become actionable tool errors", async () => {
	const pi = fakePi();
	registerBrowserTools(
		pi,
		fakeBrowser({
			snapshot: async () => {
				throw new BrowserBridgeError("no active tab", "browser-not-open", 409, false);
			},
		}),
	);
	const result = await pi.tools.get("browser_snapshot").execute("call", {}, undefined);
	assert.equal(result.isError, true);
	assert.equal(result.details.code, "browser-not-open");
	assert.equal(result.details.retryable, false);
	assert.match(result.content[0].text, /no open page/i);
});

test("screenshot returns image content", async () => {
	const pi = fakePi();
	registerBrowserTools(pi, fakeBrowser());
	const result = await pi.tools.get("browser_screenshot").execute("call", {}, undefined);
	const image = result.content.find((part) => part.type === "image");
	assert.equal(image?.data, "abc");
	assert.equal(result.content[0].type, "text");
});

test("browser tools are registered only when the bridge env exists", () => {
	const context = { approvals: {}, browserContext: new BrowserContextStore() };
	const previous = {
		bridge: process.env.AGENT_BROWSER_BRIDGE,
		token: process.env.AGENT_BROWSER_TOKEN,
	};
	try {
		delete process.env.AGENT_BROWSER_BRIDGE;
		delete process.env.AGENT_BROWSER_TOKEN;
		const without = createHostExtensions(context);
		assert.equal(without.some((extension) => extension.name === "browser"), false);

		process.env.AGENT_BROWSER_BRIDGE = "http://127.0.0.1:1234";
		process.env.AGENT_BROWSER_TOKEN = "token";
		const withBridge = createHostExtensions(context);
		assert.equal(withBridge.some((extension) => extension.name === "browser"), true);
		assert.equal(withBridge.some((extension) => extension.name === "browser-context"), true);
	} finally {
		if (previous.bridge === undefined) delete process.env.AGENT_BROWSER_BRIDGE;
		else process.env.AGENT_BROWSER_BRIDGE = previous.bridge;
		if (previous.token === undefined) delete process.env.AGENT_BROWSER_TOKEN;
		else process.env.AGENT_BROWSER_TOKEN = previous.token;
	}
});

test("browser context appends metadata only when tabs are known", () => {
	const store = new BrowserContextStore();
	let handler;
	const extension = createBrowserContextExtension(store);
	extension.factory({
		on(event, next) {
			if (event === "before_agent_start") handler = next;
		},
	});
	const base = { type: "before_agent_start", systemPrompt: "SYSTEM", messageType: "user", prompt: "hi" };
	assert.equal(handler(base), undefined);

	store.set({
		activeTabId: 1,
		tabs: [{ id: 1, title: "Example", url: "https://example.com", active: true, chars: 42, headingCount: 1 }],
		omitted: 0,
	});
	const result = handler(base);
	assert.match(result.systemPrompt, /SYSTEM/);
	assert.match(result.systemPrompt, /当前内置浏览器/);
	assert.match(result.systemPrompt, /Example/);
});

test("custom tool and MCP providers register through the same extension API", () => {
	const pi = fakePi();
	const tool = { name: "my_tool", label: "My", description: "x", parameters: { type: "object", properties: {} }, execute: async () => ({ content: [], details: {} }) };
	const custom = createCustomToolsProvider("host-tools", [tool]);
	const customExtension = custom.create({});
	assert.ok(customExtension);
	customExtension.factory(pi);
	assert.ok(pi.tools.has("my_tool"));

	const mcp = createMcpServersProvider("host-mcp", [
		{ name: "docs", config: { url: "https://example.com/mcp" } },
	]);
	const mcpExtension = mcp.create({});
	assert.ok(mcpExtension);
	mcpExtension.factory(pi);
	assert.ok(pi.mcpServers.has("docs"));
});
