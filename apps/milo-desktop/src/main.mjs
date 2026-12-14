// The Electron shell: one window, one milo-web server child process.
//
// The window always loads an http:// URL. The page uses relative fetches and an
// EventSource, which a file:// document cannot do (its origin is null), so the
// server in src/server/main.ts also serves the built SPA.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
	app,
	BrowserWindow,
	dialog,
	ipcMain,
	Menu,
	nativeImage,
	nativeTheme,
	screen,
	shell,
	Tray,
	WebContentsView,
} from "electron";
import { loadBrowserPackage, startBrowserHost } from "./browser-host.mjs";
import { getFailurePage, getLoadingPage } from "./pages.mjs";
import { isDirectory, readPreferences, writePreferences } from "./preferences.mjs";
import { isServerAlive, pickFreePort, startServer, stopServer, waitForServer } from "./server-process.mjs";
import { clampBounds, MIN_SIZE } from "./window-state.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
const devMode = process.argv.includes("--dev");
const devWebUrl = process.env.MILO_DESKTOP_WEB_URL ?? "http://localhost:5173";
const devServerUrl = "http://127.0.0.1:8787";
const packaged = app.isPackaged;

// A packaged app runs the bundled server under Electron's own Node. A source
// checkout runs the TS entry with the system Node instead: that is the runtime
// milo-web documents (>= 22.19), and endpoint DLP on some machines keeps .ts
// files encrypted at rest, which Electron cannot read.
const devNode = process.env.MILO_DESKTOP_NODE ?? "node";
const serverEntry = packaged
	? path.join(process.resourcesPath, "server", "server.mjs")
	: path.join(repoRoot, "apps", "milo-web", "src", "server", "main.ts");
const serverCwd = packaged ? path.dirname(serverEntry) : path.join(repoRoot, "apps", "milo-web");
const webRoot = packaged
	? path.join(process.resourcesPath, "web")
	: path.join(repoRoot, "apps", "milo-web", "dist");

const MAX_RESTARTS = 5;
const STABLE_AFTER_MS = 30_000;

// The window is frameless: no native title bar and no window-control overlay, so
// nothing of the OS paints over the page (an overlay showed as a white block on
// the splash). The page draws its own controls and the shell moves the window
// for them. macOS keeps its traffic lights.
const IS_WINDOWS = process.platform === "win32";
const IS_MAC = process.platform === "darwin";

app.setName("Milo");

let prefsFile = "";
let logFile = "";
let mainWindow = null;
let serverProcess = null;
let managedServer = false;
let serverOutput = "";
let serverUrl = "";
let workspace = "";
let quitting = false;
let restartAttempt = 0;
let restartTimer = null;
let stableTimer = null;
let shutdownStarted = false;
let rendererReloads = 0;
let tray = null;
let browserHost = null;

if (!app.requestSingleInstanceLock()) {
	app.quit();
} else {
	app.on("second-instance", focusWindow);
	void app.whenReady().then(bootstrap).catch(fatal);
}

// The window hides to the tray instead of closing, so this only fires on a real
// quit path.
app.on("window-all-closed", () => {
	if (!tray) app.quit();
});
app.on("before-quit", (event) => {
	quitting = true;
	clearTimeout(restartTimer);
	clearTimeout(stableTimer);
	const browser = browserHost;
	browserHost = null;
	if (browser) void browser.stop().catch((error) => log(`browser stop failed: ${serializeError(error)}`));
	if (shutdownStarted || !managedServer || !serverProcess) return;
	// Ask the server to dispose the session (flush its JSONL) before killing it.
	event.preventDefault();
	shutdownStarted = true;
	void stopGracefully().finally(() => app.quit());
});

async function bootstrap() {
	prefsFile = path.join(app.getPath("userData"), "desktop.json");
	logFile = path.join(app.getPath("userData"), "logs", "main.log");
	rotateLog(logFile);
	log(`start version=${app.getVersion()} packaged=${packaged} dev=${devMode}`);
	workspace = resolveWorkspace();
	installMenu();
	installIpc();
	await createWindow();
	await startBrowser();
	createTray();
	await connect();
}

async function createWindow() {
	const bounds = clampBounds(
		readPreferences(prefsFile).windowBounds,
		screen.getAllDisplays().map((display) => display.workArea),
	);
	const window = new BrowserWindow({
		...(bounds ?? { width: 1280, height: 860 }),
		minWidth: MIN_SIZE.width,
		minHeight: MIN_SIZE.height,
		show: false,
		backgroundColor: nativeTheme.shouldUseDarkColors ? "#0b0b0d" : "#e8e8ea",
		autoHideMenuBar: true,
		title: "Milo",
		// macOS keeps its traffic lights inset over the sidebar; everywhere else the
		// page owns the whole frame and draws the controls.
		...(IS_MAC ? { titleBarStyle: "hiddenInset" } : { frame: false }),
		webPreferences: {
			preload: path.join(here, "preload.cjs"),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			// Streaming tokens must keep painting while the window is in the background.
			backgroundThrottling: false,
			spellcheck: false,
		},
	});
	mainWindow = window;
	updateTitle();

	window.once("ready-to-show", () => window.show());
	// The page swaps its maximize icon from this; it cannot observe the window.
	const sendMaximized = () => {
		if (!window.isDestroyed()) window.webContents.send("window:maximized", window.isMaximized());
	};
	window.on("maximize", sendMaximized);
	window.on("unmaximize", sendMaximized);
	window.webContents.on("did-finish-load", sendMaximized);
	window.on("close", (event) => {
		saveWindowBounds(window);
		if (quitting) return;
		// Closing the window keeps Milo running for scheduled work; quit from the
		// tray menu or the File menu.
		event.preventDefault();
		window.hide();
	});
	window.on("closed", () => {
		if (mainWindow === window) {
			mainWindow = null;
			browserHost?.setHostWindow(null);
		}
	});
	window.webContents.on("did-finish-load", () => log(`page loaded: ${window.webContents.getURL()}`));
	window.webContents.on("render-process-gone", (_event, details) => {
		log(`renderer gone: ${details.reason} exitCode=${details.exitCode}`);
		if (quitting || details.reason === "clean-exit" || rendererReloads >= 2) return;
		rendererReloads += 1;
		setTimeout(() => {
			if (mainWindow && !mainWindow.isDestroyed()) void mainWindow.reload();
		}, 500);
	});
	window.webContents.on("did-fail-load", (_event, code, description, url) => {
		log(`page failed to load: ${code} ${description} ${url}`);
	});
	window.webContents.setWindowOpenHandler(({ url }) => {
		openExternal(url);
		return { action: "deny" };
	});
	// Markdown links and OAuth pages must not replace the app window.
	window.webContents.on("will-navigate", (event, url) => {
		const own = [serverUrl, devMode ? devWebUrl : ""].filter(Boolean);
		if (own.some((base) => url.startsWith(base))) return;
		event.preventDefault();
		openExternal(url);
	});

	await window.loadURL(getLoadingPage({ dark: nativeTheme.shouldUseDarkColors }));
}

/**
 * Start the browser before the agent server so every server restart inherits a
 * live bridge. A failure is logged and the app continues without browser tools.
 */
async function startBrowser() {
	if (process.env.MILO_DESKTOP_BROWSER === "0") {
		log("browser host disabled by MILO_DESKTOP_BROWSER=0");
		return;
	}
	try {
		browserHost = await startBrowserHost({
			WebContentsView,
			ipcMain,
			getWindow: () => mainWindow,
			getContentSize: (event) => {
				const window = BrowserWindow.fromWebContents(event.sender);
				if (!window || window.isDestroyed()) return { width: 0, height: 0 };
				const [width, height] = window.getContentSize();
				return { width, height };
			},
			browserPackage: loadBrowserPackage({ packaged, resourcesPath: process.resourcesPath }),
			log,
		});
	} catch (error) {
		log(`browser host failed: ${serializeError(error)}`);
	}
}

async function connect() {
	try {
		serverUrl = await ensureServer();
		const target = devMode ? devWebUrl : serverUrl;
		await waitForServer(target, { isAlive: () => !quitting && (managedServer ? isProcessAlive() : devMode) });
		log(`window -> ${target}`);
		await mainWindow?.loadURL(target);
		scheduleStabilityReset();
	} catch (error) {
		const message = serializeError(error);
		log(`connect failed: ${message}`);
		await showFailure(`本地服务没有启动：${message}`);
	}
}

/** Dev: reuse a running `npm run dev` server so both workflows can coexist. */
async function ensureServer() {
	if (devMode) {
		const snapshot = await readServerSnapshot(devServerUrl);
		if (snapshot) {
			managedServer = false;
			if (snapshot.cwd !== workspace) {
				workspace = snapshot.cwd;
				updateTitle();
				log(`adopted workspace from dev server: ${workspace}`);
			}
			log(`reusing dev server on ${devServerUrl}`);
			if (browserHost) {
				log("browser tools unavailable: the reused dev server was not started with the bridge env");
			}
			return devServerUrl;
		}
		return spawnServer(8787);
	}
	return spawnServer(await pickFreePort());
}

async function readServerSnapshot(url) {
	try {
		const response = await fetch(`${url}/api/v1/session`, { signal: AbortSignal.timeout(1500) });
		if (!response.ok) return null;
		const snapshot = await response.json();
		return typeof snapshot?.cwd === "string" ? snapshot : null;
	} catch {
		return null;
	}
}

async function spawnServer(port) {
	const url = `http://127.0.0.1:${port}`;
	serverOutput = "";
	serverProcess = startServer({
		execPath: packaged ? process.execPath : devNode,
		runAsNode: packaged,
		entry: serverEntry,
		cwd: serverCwd,
		env: {
			...process.env,
			...(browserHost ? browserHost.env : {}),
			MILO_WEB_PORT: String(port),
			MILO_WEB_CWD: workspace,
			...(devMode ? {} : { MILO_WEB_WEB_ROOT: webRoot }),
		},
		onOutput: (line) => {
			serverOutput = `${serverOutput}${line}\n`.slice(-4000);
			log(line);
		},
	});
	managedServer = true;
	serverProcess.once("exit", onServerExit);
	await waitForServer(url, { isAlive: isProcessAlive });
	return url;
}

function onServerExit(code, signal) {
	serverProcess = null;
	managedServer = false;
	log(`server exited code=${code} signal=${signal}`);
	if (!quitting) scheduleRestart();
}

function scheduleRestart() {
	if (quitting || restartTimer) return;
	if (restartAttempt >= MAX_RESTARTS) {
		log(`restart limit reached (${MAX_RESTARTS})`);
		void showFailure("本地服务多次异常退出，已停止自动重启。请查看日志后重新打开应用。");
		return;
	}
	restartAttempt += 1;
	const delay = 1000 * 2 ** (restartAttempt - 1);
	log(`restart in ${delay}ms (${restartAttempt}/${MAX_RESTARTS})`);
	restartTimer = setTimeout(() => {
		restartTimer = null;
		void restartAfterCrash();
	}, delay);
}

async function restartAfterCrash() {
	await showLoading();
	try {
		serverUrl = await ensureServer();
		const target = devMode ? devWebUrl : serverUrl;
		await waitForServer(target, { isAlive: () => !quitting });
		await mainWindow?.loadURL(target);
		scheduleStabilityReset();
		log("server restarted, window reloaded");
	} catch (error) {
		log(`restart failed: ${serializeError(error)}`);
		scheduleRestart();
	}
}

function scheduleStabilityReset() {
	clearTimeout(stableTimer);
	stableTimer = setTimeout(() => {
		stableTimer = null;
		restartAttempt = 0;
	}, STABLE_AFTER_MS);
	stableTimer.unref?.();
}

async function chooseWorkspace() {
	if (!mainWindow) return;
	if (devMode && !managedServer) {
		void dialog.showMessageBox({
			type: "info",
			title: "开发模式",
			message: "当前复用 8787 上的 milo-web dev server，无法切换工作区。",
			detail: "先停掉那个 dev server，再启动 Milo 桌面端，就可以在菜单里切换工作区。",
			buttons: ["好"],
		});
		return;
	}
	const result = await dialog.showOpenDialog(mainWindow, {
		title: "选择 Milo 的工作区",
		defaultPath: workspace,
		properties: ["openDirectory", "createDirectory"],
	});
	const picked = result.filePaths[0];
	if (result.canceled || !picked) return;
	await switchWorkspace(picked);
}

async function switchWorkspace(directory) {
	workspace = directory;
	writePreferences(prefsFile, { ...readPreferences(prefsFile), workspace: directory });
	updateTitle();
	log(`workspace -> ${directory}`);
	await showLoading();
	await stopGracefully();
	restartAttempt = 0;
	await connect();
}

/** Dispose the session over HTTP, then kill whatever is left of the tree. */
async function stopGracefully() {
	clearTimeout(restartTimer);
	restartTimer = null;
	if (!managedServer || !serverProcess) return;
	const child = serverProcess;
	serverProcess = null;
	managedServer = false;
	try {
		await fetch(`${serverUrl}/api/v1/shutdown`, { method: "POST", signal: AbortSignal.timeout(1500) });
		await waitForExit(child, 2000);
	} catch {
		// Old server without the route, or already gone: fall through to the kill.
	}
	stopServer(child);
}

function waitForExit(child, timeoutMs) {
	return new Promise((resolve) => {
		if (child.exitCode !== null || child.signalCode !== null) {
			resolve(true);
			return;
		}
		const timer = setTimeout(() => resolve(false), timeoutMs);
		child.once("exit", () => {
			clearTimeout(timer);
			resolve(true);
		});
	});
}

/** Keep one previous log; rotating on start is enough for a desktop session. */
function rotateLog(file) {
	try {
		if (!fs.existsSync(file) || fs.statSync(file).size < 1_000_000) return;
		fs.rmSync(`${file}.2`, { force: true });
		if (fs.existsSync(`${file}.1`)) fs.renameSync(`${file}.1`, `${file}.2`);
		fs.renameSync(file, `${file}.1`);
	} catch {
		// A log that cannot rotate must not block startup.
	}
}

async function showLoading() {
	if (!mainWindow || mainWindow.isDestroyed()) return;
	await mainWindow.loadURL(getLoadingPage({ dark: nativeTheme.shouldUseDarkColors }));
}

async function showFailure(message) {
	if (!mainWindow || mainWindow.isDestroyed()) return;
	await mainWindow.loadURL(
		getFailurePage({
			dark: nativeTheme.shouldUseDarkColors,
			message,
			logFile,
			workspace,
			output: serverOutput,
		}),
	);
}

function resolveWorkspace() {
	const preferences = readPreferences(prefsFile);
	const saved = typeof preferences.workspace === "string" ? preferences.workspace : "";
	if (saved && isDirectory(saved)) return saved;
	const fallback = path.join(app.getPath("documents"), "Milo");
	fs.mkdirSync(fallback, { recursive: true });
	writePreferences(prefsFile, { ...preferences, workspace: fallback });
	log(saved ? `workspace ${saved} is gone, using ${fallback}` : `workspace default ${fallback}`);
	return fallback;
}

function installMenu() {
	Menu.setApplicationMenu(
		Menu.buildFromTemplate([
			{
				label: "文件",
				submenu: [
					{ label: "打开工作区…", accelerator: "CmdOrCtrl+Shift+O", click: () => void chooseWorkspace() },
					{ label: "打开日志文件", click: () => shell.showItemInFolder(logFile) },
					{ type: "separator" },
					{ label: "退出", role: "quit" },
				],
			},
			{
				label: "编辑",
				submenu: [
					{ label: "撤销", role: "undo" },
					{ label: "重做", role: "redo" },
					{ type: "separator" },
					{ label: "剪切", role: "cut" },
					{ label: "复制", role: "copy" },
					{ label: "粘贴", role: "paste" },
					{ label: "全选", role: "selectAll" },
				],
			},
			{
				label: "视图",
				submenu: [
					{ label: "重新加载", role: "reload" },
					{ label: "强制重新加载", role: "forceReload" },
					{ label: "开发者工具", role: "toggleDevTools" },
					{ type: "separator" },
					{ label: "实际大小", role: "resetZoom" },
					{ label: "放大", role: "zoomIn" },
					{ label: "缩小", role: "zoomOut" },
				],
			},
			{ label: "帮助", submenu: [{ label: "关于 Milo", click: showAbout }] },
		]),
	);
}

function showAbout() {
	const detail = [
		`Electron ${process.versions.electron}`,
		`Chromium ${process.versions.chrome}`,
		`Node ${process.versions.node}`,
		"",
		`工作区：${workspace}`,
		`日志：${logFile}`,
	].join("\n");
	void dialog.showMessageBox({
		type: "info",
		title: "关于 Milo",
		message: `Milo ${app.getVersion()}`,
		detail,
		buttons: ["好"],
	});
}

function updateTitle() {
	const name = path.basename(workspace) || workspace;
	mainWindow?.setTitle(`Milo — ${name}`);
}

function saveWindowBounds(window) {
	if (window.isDestroyed() || window.isMinimized() || window.isFullScreen()) return;
	writePreferences(prefsFile, { ...readPreferences(prefsFile), windowBounds: window.getBounds() });
}

/** The window controls live in the page now; these handlers move the window. */
function installIpc() {
	// Read by the preload before it exposes window.agentBrowser. The main page is
	// loaded after startBrowser(), so it sees the final value; the loading page
	// runs before it and simply gets false.
	ipcMain.on("agent-browser:available", (event) => {
		event.returnValue = browserHost !== null;
	});
	ipcMain.on("window:minimize", () => {
		focusedWindow()?.minimize();
	});
	ipcMain.on("window:toggle-maximize", () => {
		const window = focusedWindow();
		if (!window) return;
		if (window.isMaximized()) window.unmaximize();
		else window.maximize();
	});
	ipcMain.on("window:close", () => {
		focusedWindow()?.close();
	});
}

function focusedWindow() {
	const focused = BrowserWindow.getFocusedWindow();
	if (focused && !focused.isDestroyed()) return focused;
	if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
	return null;
}

function trayIconPath() {
	return packaged
		? path.join(process.resourcesPath, "icon.png")
		: path.resolve(here, "..", "build", "icon.png");
}

/** The app lives in the tray: closing the window hides it, quitting is explicit. */
function createTray() {
	const image = nativeImage.createFromPath(trayIconPath());
	if (image.isEmpty()) {
		log(`tray icon missing: ${trayIconPath()}`);
		return;
	}
	tray = new Tray(image.resize({ width: 16, height: 16 }));
	tray.setToolTip("Milo");
	tray.setContextMenu(
		Menu.buildFromTemplate([
			{ label: "显示 Milo", click: showWindow },
			{ label: "打开工作区…", click: () => void chooseWorkspace() },
			{ type: "separator" },
			{
				label: "退出 Milo",
				click: () => {
					quitting = true;
					app.quit();
				},
			},
		]),
	);
	tray.on("click", showWindow);
	tray.on("double-click", showWindow);
	log("tray ready");
}

function showWindow() {
	if (!mainWindow || mainWindow.isDestroyed()) return;
	if (mainWindow.isMinimized()) mainWindow.restore();
	mainWindow.show();
	mainWindow.focus();
}

function focusWindow() {
	if (!mainWindow || mainWindow.isDestroyed()) return;
	if (mainWindow.isMinimized()) mainWindow.restore();
	mainWindow.show();
	mainWindow.focus();
}

function openExternal(url) {
	if (/^(https?:|mailto:)/i.test(url)) void shell.openExternal(url);
}

function isProcessAlive() {
	return serverProcess !== null && serverProcess.exitCode === null && serverProcess.signalCode === null;
}

function serializeError(error) {
	return error instanceof Error ? (error.stack ?? error.message) : String(error);
}

function log(message) {
	const line = `[${new Date().toISOString()}] ${message}`;
	console.log(line);
	try {
		fs.mkdirSync(path.dirname(logFile), { recursive: true });
		fs.appendFileSync(logFile, `${line}\n`);
	} catch {
		// Logging must never take the app down.
	}
}

function fatal(error) {
	log(`fatal: ${serializeError(error)}`);
	dialog.showErrorBox("Milo 启动失败", serializeError(error));
	app.quit();
}
