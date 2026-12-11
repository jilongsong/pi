// Starts the API server and the Vite dev server in one terminal.
import { spawn } from "node:child_process";

const isWindows = process.platform === "win32";
const npm = isWindows ? "npm.cmd" : "npm";
const children = ["dev:server", "dev:web"].map((script) =>
	spawn(npm, ["run", script], { stdio: "inherit", shell: isWindows }),
);

let stopping = false;
// Ctrl+C reaches both children on Windows; taskkill guards against orphans
// when only one of them is still alive.
const stop = (code) => {
	if (stopping) return;
	stopping = true;
	for (const child of children) {
		if (child.exitCode !== null) continue;
		if (isWindows) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
		else child.kill("SIGTERM");
	}
	setTimeout(() => process.exit(code), 500);
};

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

for (const child of children) {
	child.on("exit", (code) => {
		if (!stopping) stop(code ?? 0);
	});
}
