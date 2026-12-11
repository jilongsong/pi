// Runs Vite (milo-web's dev server) and Electron together. Electron spawns the
// API server itself on 8787, which is what the Vite proxy targets.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import electronPath from "electron";

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, "..");
const repoRoot = path.resolve(appDir, "../..");
const isWindows = process.platform === "win32";
const npm = isWindows ? "npm.cmd" : "npm";
const webUrl = process.env.MILO_DESKTOP_WEB_URL ?? "http://localhost:5173";

const children = [];
let stopping = false;

function stop(code) {
	if (stopping) return;
	stopping = true;
	for (const child of children) {
		if (child.exitCode !== null) continue;
		if (isWindows) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
		else child.kill("SIGTERM");
	}
	setTimeout(() => process.exit(code), 400);
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

const vite = spawn(npm, ["--workspace", "@earendil-works/milo-web", "run", "dev:web"], {
	cwd: repoRoot,
	stdio: "inherit",
	shell: isWindows,
});
children.push(vite);
vite.once("exit", (code) => {
	if (!stopping) stop(code ?? 1);
});

await waitForHttp(webUrl, 60_000).catch((error) => {
	console.error(error instanceof Error ? error.message : String(error));
	stop(1);
});

const electron = spawn(electronPath, [appDir, "--dev"], { stdio: "inherit", cwd: appDir });
children.push(electron);
electron.once("exit", (code) => {
	if (!stopping) stop(code ?? 0);
});

async function waitForHttp(url, timeoutMs) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
			if (response.ok) return;
		} catch {
			// Vite is still starting.
		}
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	throw new Error(`Vite did not answer on ${url} within ${timeoutMs}ms`);
}
