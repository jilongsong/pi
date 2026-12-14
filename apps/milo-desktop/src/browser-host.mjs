// The Electron side of the built-in browser.
//
// The WebContentsView kernel and the loopback bridge live in agent-browser;
// this module owns the part that is specific to Milo: the IPC channel table,
// the window that hosts the views, and the env vars the agent server needs.
// It is separate from main.mjs so the channel mapping can be tested without
// starting Electron.
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/**
 * Load the package from the workspace in development, and from the extraResources
 * copy in a packaged app. The fallback keeps packaging independent of whether
 * electron-builder follows the workspace symlink.
 */
export function loadBrowserPackage({ packaged, resourcesPath }) {
	if (!packaged) return require("agent-browser/main");
	return require(path.join(resourcesPath, "agent-browser", "src", "main", "index.cjs"));
}

/** Map every IPC channel to the panel method with the same semantics. */
export function registerBrowserIpc({ ipcMain, panel, bridge, channels, getContentSize }) {
	const handlers = {
		[channels.open]: (_event, url) => panel.open(url),
		[channels.close]: () => panel.close(),
		[channels.navigate]: (_event, url) => panel.navigate(url),
		[channels.back]: () => panel.back(),
		[channels.forward]: () => panel.forward(),
		[channels.reload]: () => panel.reload(),
		[channels.state]: () => panel.getState(),
		[channels.freeze]: () => panel.freeze(),
		[channels.tabOpen]: (_event, url) => panel.openTab(url),
		[channels.tabClose]: (_event, tabId) => panel.closeTab(tabId),
		[channels.tabActivate]: (_event, tabId) => panel.activateTab(tabId),
		[channels.tabCloseAll]: () => panel.closeAll(),
		[channels.tabs]: () => panel.listTabs(),
		[channels.autoReveal]: (_event, enabled) => bridge.setAutoReveal(enabled),
	};

	for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, handler);

	ipcMain.handle(channels.setBounds, (event, payload) => {
		// The sender's content size is the clamp container: a second window would
		// otherwise clamp the rectangle against the wrong window.
		return panel.setBounds(payload?.rect ?? payload, getContentSize(event));
	});

	return () => {
		for (const channel of Object.keys(handlers)) ipcMain.removeHandler?.(channel);
		ipcMain.removeHandler?.(channels.setBounds);
	};
}

/**
 * Start the panel and the bridge, register IPC, and return the env the agent
 * server should inherit. Failures are thrown so the caller can log and continue
 * without browser tools rather than taking the app down.
 */
export async function startBrowserHost({
	WebContentsView,
	ipcMain,
	getWindow,
	getContentSize,
	browserPackage,
	log = () => {},
}) {
	const { createBrowserPanel, createBrowserBridge, buildBrowserBridgeEnv, createBrowserChannels } = browserPackage;
	const channels = createBrowserChannels();

	const send = (channel, payload) => {
		const window = getWindow();
		if (!window || window.isDestroyed()) return;
		window.webContents.send(channel, payload);
	};

	const panel = createBrowserPanel({
		WebContentsView,
		onState: (state) => send(channels.state, state),
		onShowRequest: (payload) => send(channels.show, payload),
		onCommand: (payload) => send(channels.command, payload),
	});
	const window = getWindow();
	if (window) panel.setHostWindow(window);

	const bridge = createBrowserBridge({ panel });
	let endpoint;
	try {
		endpoint = await bridge.start();
	} catch (error) {
		await bridge.stop().catch(() => {});
		panel.close();
		throw error;
	}

	const removeIpc = registerBrowserIpc({ ipcMain, panel, bridge, channels, getContentSize });
	log(`browser bridge ${endpoint.url}`);

	return {
		panel,
		bridge,
		channels,
		endpoint,
		env: buildBrowserBridgeEnv(endpoint),
		setHostWindow(next) {
			panel.setHostWindow(next);
		},
		async stop() {
			removeIpc();
			try {
				await bridge.stop();
			} finally {
				panel.close();
			}
		},
	};
}
