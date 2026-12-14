// Builds the packaged server: our Hono entry bundled into one ESM file, next to
// a production dependency tree installed from the local artifact set. Electron's
// Node runs the result as `resources/server/server.mjs`.
//
// Usage: node scripts/build-server.mjs [--manifest <path>]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readArtifactSet } from "../../../scripts/package-artifacts.mjs";
import { wireConsumer } from "../../../scripts/local-package-install.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, "..");
const repoRoot = resolve(appDir, "../..");
const serverDir = join(appDir, "vendor", "server");
const webServerEntry = join(repoRoot, "apps", "milo-web", "src", "server", "main.ts");
const npmCli = process.env.npm_execpath;

const manifestArg = process.argv.indexOf("--manifest");
const manifestPath = resolve(
	manifestArg === -1 ? join(repoRoot, ".artifacts", "milo-desktop", "manifest.json") : process.argv[manifestArg + 1],
);
if (!existsSync(manifestPath)) {
	throw new Error(`Artifact manifest not found: ${manifestPath}\nRun: npm run pack:packages -- --out .artifacts/milo-desktop --skip-build`);
}

// The web app declares these; the packaged server must run them at the same
// versions it was tested with. The kernel comes from the local artifact set, so
// its version is the working tree's, not the published one.
const webPackage = JSON.parse(readFileSync(join(repoRoot, "apps", "milo-web", "package.json"), "utf8"));
const kernelPackage = JSON.parse(readFileSync(join(repoRoot, "packages", "coding-agent", "package.json"), "utf8"));
const codemodePackage = JSON.parse(readFileSync(join(repoRoot, "packages", "codemode", "package.json"), "utf8"));
const mcpPackage = JSON.parse(readFileSync(join(repoRoot, "packages", "mcp", "package.json"), "utf8"));
const dependencies = {
	hono: webPackage.dependencies.hono,
	"@hono/node-server": webPackage.dependencies["@hono/node-server"],
	zod: webPackage.dependencies.zod,
	"@earendil-works/pi-coding-agent": kernelPackage.version,
	"@earendil-works/pi-codemode": codemodePackage.version,
	"@earendil-works/pi-mcp": mcpPackage.version,
};

rmSync(serverDir, { recursive: true, force: true });
mkdirSync(serverDir, { recursive: true });
writeFileSync(
	join(serverDir, "package.json"),
	`${JSON.stringify({ name: "milo-server", private: true, type: "module", main: "server.mjs", dependencies }, null, "\t")}\n`,
);

const artifactSet = readArtifactSet(manifestPath);
wireConsumer({
	artifactSet,
	consumerDirectory: serverDir,
	packageNames: ["@earendil-works/pi-coding-agent", "@earendil-works/pi-codemode", "@earendil-works/pi-mcp"],
});
if (!npmCli || !existsSync(npmCli)) throw new Error("Run this script through `npm run` so npm_execpath is set.");
execFileSync(process.execPath, [npmCli, "install", "--ignore-scripts", "--omit=dev", "--include=optional", "--no-audit", "--no-fund"], {
	cwd: serverDir,
	stdio: "inherit",
});

// The kernel and its discovery helpers only need dist and their manifests at runtime.
for (const packageName of [
	"@earendil-works/pi-coding-agent",
	"@earendil-works/pi-ai",
	"@earendil-works/pi-tui",
	"@earendil-works/pi-codemode",
	"@earendil-works/pi-mcp",
]) {
	for (const extra of ["docs", "examples", "schemas"]) {
		rmSync(join(serverDir, "node_modules", ...packageName.split("/"), extra), { recursive: true, force: true });
	}
}

// Bundle our server sources into one ESM entry. The kernel, Hono and zod stay
// external so they keep their real package directories (jiti, wasm, dynamic
// requires), which a full bundle would break. agent-browser is bundled on
// purpose: it is a private workspace package that ships TypeScript sources and
// is not part of the packaged dependency tree.
execFileSync(
	join(repoRoot, "node_modules", ".bin", process.platform === "win32" ? "esbuild.cmd" : "esbuild"),
	[
		webServerEntry,
		"--bundle",
		"--platform=node",
		"--format=esm",
		"--target=node22",
		"--external:@earendil-works/*",
		"--external:hono",
		"--external:hono/*",
		"--external:@hono/node-server",
		"--external:@hono/node-server/*",
		"--external:zod",
		"--log-level=warning",
		`--outfile=${join(serverDir, "server.mjs")}`,
	],
	{ cwd: repoRoot, stdio: "inherit", shell: process.platform === "win32" },
);

console.log(`Server built: ${join(serverDir, "server.mjs")}`);
