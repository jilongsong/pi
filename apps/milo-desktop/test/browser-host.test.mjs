// The browser host's channel table, independent of Electron.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { loadBrowserPackage, registerBrowserIpc, startBrowserHost } from "../src/browser-host.mjs";

const require = createRequire(import.meta.url);
const { createBrowserChannels } = require("agent-browser/main");

function fakeIpcMain() {
	const handlers = new Map();
	return {
		handlers,
		handle(channel, handler) {
			handlers.set(channel, handler);
		},
		removeHandler(channel) {
			handlers.delete(channel);
		},
		invoke(channel, event, ...args) {
			const handler = handlers.get(channel);
			if (!handler) throw new Error(`no handler for ${channel}`);
			return handler(event, ...args);
		},
	};
}

function fakePanel() {
	const calls = [];
	const record = (name) => async (...args) => {
		calls.push([name, ...args]);
		return { panel: name };
	};
	return {
		calls,
		setHostWindow: (window) => calls.push(["setHostWindow", window]),
		open: record("open"),
		close: record("close"),
		navigate: record("navigate"),
		back: record("back"),
		forward: record("forward"),
		reload: record("reload"),
		getState: record("getState"),
		freeze: record("freeze"),
		openTab: record("openTab"),
		closeTab: record("closeTab"),
		activateTab: record("activateTab"),
		closeAll: record("closeAll"),
		listTabs: record("listTabs"),
		setBounds: (rect, container) => {
			calls.push(["setBounds", rect, container]);
			return { rect };
		},
	};
}

test("loadBrowserPackage resolves the workspace package in development", () => {
	const browserPackage = loadBrowserPackage({ packaged: false, resourcesPath: "" });
	assert.equal(typeof browserPackage.createBrowserPanel, "function");
	assert.equal(typeof browserPackage.createBrowserBridge, "function");
});

test("registerBrowserIpc maps channels and returns a cleanup", async () => {
	const ipcMain = fakeIpcMain();
	const panel = fakePanel();
	const bridge = {
		setAutoReveal: (enabled) => ({ enabled }),
	};
	const channels = createBrowserChannels();
	const container = { width: 1200, height: 800 };
	const cleanup = registerBrowserIpc({
		ipcMain,
		panel,
		bridge,
		channels,
		getContentSize: () => container,
	});

	await ipcMain.invoke(channels.open, {}, "example.com");
	await ipcMain.invoke(channels.tabOpen, {}, "example.org");
	await ipcMain.invoke(channels.autoReveal, {}, false);
	await ipcMain.invoke(channels.setBounds, {}, { rect: { x: 1, y: 2, width: 3, height: 4, visible: true } });

	assert.deepEqual(panel.calls, [
		["open", "example.com"],
		["openTab", "example.org"],
		["setBounds", { x: 1, y: 2, width: 3, height: 4, visible: true }, container],
	]);

	cleanup();
	assert.equal(ipcMain.handlers.size, 0);
});

test("startBrowserHost wires the window, bridge and env", async () => {
	const ipcMain = fakeIpcMain();
	const panel = fakePanel();
	const calls = [];
	const window = { isDestroyed: () => false, webContents: { send: (channel, payload) => calls.push([channel, payload]) } };
	let bridgeOptions;
	const bridge = {
		start: async () => ({ url: "http://127.0.0.1:1234", token: "t" }),
		stop: async () => calls.push(["bridge.stop"]),
		setAutoReveal: () => {},
	};
	const browserPackage = {
		createBrowserChannels,
		createBrowserPanel: (options) => {
			calls.push(["createBrowserPanel", options]);
			return panel;
		},
		createBrowserBridge: (options) => {
			bridgeOptions = options;
			return bridge;
		},
		buildBrowserBridgeEnv: (endpoint) => ({
			AGENT_BROWSER_ENABLED: "1",
			AGENT_BROWSER_BRIDGE: endpoint.url,
			AGENT_BROWSER_TOKEN: endpoint.token,
		}),
	};

	const host = await startBrowserHost({
		WebContentsView: class {},
		ipcMain,
		getWindow: () => window,
		getContentSize: () => ({ width: 1200, height: 800 }),
		browserPackage,
	});

	assert.equal(bridgeOptions.panel, panel);
	assert.deepEqual(host.env, {
		AGENT_BROWSER_ENABLED: "1",
		AGENT_BROWSER_BRIDGE: "http://127.0.0.1:1234",
		AGENT_BROWSER_TOKEN: "t",
	});
	assert.ok(panel.calls.some(([name]) => name === "setHostWindow"));
	await host.stop();
	assert.ok(calls.some(([name]) => name === "bridge.stop"));
});
