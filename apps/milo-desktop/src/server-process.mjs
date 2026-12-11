// The milo-web server as a child process: pick a port, spawn it under Electron's
// bundled Node, wait until it answers, and kill the whole tree on the way out.
import { spawn } from "node:child_process";
import net from "node:net";

/** Resolve with a free loopback port. */
export function pickFreePort() {
	return new Promise((resolve, reject) => {
		const probe = net.createServer();
		probe.unref();
		probe.once("error", reject);
		probe.listen(0, "127.0.0.1", () => {
			const address = probe.address();
			if (address === null || typeof address === "string") {
				probe.close(() => reject(new Error("could not read the probe port")));
				return;
			}
			const { port } = address;
			probe.close(() => resolve(port));
		});
	});
}

/** GET the snapshot endpoint; any response means something is listening. */
export async function isServerAlive(url, timeoutMs = 1500) {
	try {
		const response = await fetch(`${url}/api/v1/session`, { signal: AbortSignal.timeout(timeoutMs) });
		return response.ok;
	} catch {
		return false;
	}
}

/**
 * `runAsNode` makes process.execPath (the Electron binary) run as plain Node 24,
 * so a packaged app ships no second runtime. The variable stays in the child
 * environment, which would make any worker the agent starts through
 * process.execPath run as Node too; the server entry deletes it on its first line.
 */
export function startServer({ execPath, runAsNode = false, entry, cwd, env, onOutput }) {
	const childEnv = { ...env };
	if (runAsNode) childEnv.ELECTRON_RUN_AS_NODE = "1";
	else delete childEnv.ELECTRON_RUN_AS_NODE;
	const child = spawn(execPath, [entry], {
		cwd,
		env: childEnv,
		stdio: ["ignore", "pipe", "pipe"],
		windowsHide: true,
	});
	for (const [stream, prefix] of [
		[child.stdout, "server"],
		[child.stderr, "server:err"],
	]) {
		stream.setEncoding("utf8");
		stream.on("data", (chunk) => onOutput?.(`[${prefix}] ${String(chunk).trimEnd()}`));
	}
	return child;
}

/** Poll until the URL answers; abort early when the child is already gone. */
export async function waitForServer(url, { timeoutMs = 60_000, isAlive = () => true } = {}) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (!isAlive()) throw new Error("server exited before it became ready");
		if (await isServerAlive(url)) return;
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	throw new Error(`server not ready after ${timeoutMs}ms: ${url}`);
}

/** Windows needs the tree: the agent starts workers and shells children. */
export function stopServer(child) {
	if (!child || child.exitCode !== null || child.signalCode !== null) return;
	if (process.platform === "win32") {
		spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
		return;
	}
	child.kill("SIGTERM");
}
