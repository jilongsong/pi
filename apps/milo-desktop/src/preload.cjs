// Minimal bridge. The page talks to the local server over HTTP; IPC is only for
// what the renderer cannot do itself: the window controls the frameless shell
// no longer draws for us, and the maximize state that picks their icon.
//
// The browser API is inlined instead of requiring agent-browser/preload: this
// preload runs sandboxed, and a sandboxed preload can only require electron and
// a small set of built-ins. The channel names match the package's
// createBrowserChannels("agent-browser") exactly.
const { contextBridge, ipcRenderer } = require("electron");

const BROWSER_PREFIX = "agent-browser";
const browserChannel = (name) => `${BROWSER_PREFIX}:${name}`;
// A failed bridge start must not leave a dead toggle in the page. The main page
// loads after startBrowser(), so this read reflects the final decision.
const browserAvailable = (() => {
	try {
		return ipcRenderer.sendSync(browserChannel("available")) === true;
	} catch {
		return false;
	}
})();
const invokeBrowser = (name, ...args) => ipcRenderer.invoke(browserChannel(name), ...args);
const subscribeBrowser = (name, listener) => {
	const handler = (_event, payload) => listener(payload);
	ipcRenderer.on(browserChannel(name), handler);
	return () => ipcRenderer.removeListener(browserChannel(name), handler);
};

const browser = {
	isAvailable: true,
	open: (url) => invokeBrowser("open", url),
	close: () => invokeBrowser("close"),
	navigate: (url) => invokeBrowser("navigate", url),
	back: () => invokeBrowser("back"),
	forward: () => invokeBrowser("forward"),
	reload: () => invokeBrowser("reload"),
	getState: () => invokeBrowser("state"),
	setAutoReveal: (enabled) => invokeBrowser("auto-reveal", enabled),
	setBounds: (rect) => invokeBrowser("set-bounds", { rect }),
	freeze: () => invokeBrowser("freeze"),
	tabs: {
		open: (url) => invokeBrowser("tab-open", url),
		close: (tabId) => invokeBrowser("tab-close", tabId),
		activate: (tabId) => invokeBrowser("tab-activate", tabId),
		closeAll: () => invokeBrowser("tab-close-all"),
		list: () => invokeBrowser("tabs"),
	},
	onStateChange: (listener) => subscribeBrowser("state", listener),
	onShowRequest: (listener) => subscribeBrowser("show", listener),
	onCommand: (listener) => subscribeBrowser("command", listener),
};

contextBridge.exposeInMainWorld("miloDesktop", {
	platform: process.platform,
	versions: {
		electron: process.versions.electron,
		chrome: process.versions.chrome,
		node: process.versions.node,
	},
	window: {
		minimize: () => ipcRenderer.send("window:minimize"),
		toggleMaximize: () => ipcRenderer.send("window:toggle-maximize"),
		close: () => ipcRenderer.send("window:close"),
		/** Subscribe to maximize/restore; returns the unsubscribe function. */
		onMaximizeChange: (callback) => {
			const listener = (_event, maximized) => callback(maximized);
			ipcRenderer.on("window:maximized", listener);
			return () => ipcRenderer.removeListener("window:maximized", listener);
		},
	},
});

contextBridge.exposeInMainWorld("agentBrowser", browserAvailable ? { browser } : {});
