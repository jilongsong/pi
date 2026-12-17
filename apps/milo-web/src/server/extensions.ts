// The extensions a session loaded, plus what settings resolve to when no session is open.
//
// Two layers, one list:
// - `session`: the open session's own resource loader. Trust, settings, packages and
//   the host's inline extensions all decide what it got; this is the truth about
//   what is running, including the tools each extension registered.
// - `declaration`: `DefaultPackageManager.resolve()` without executing anything.
//   Settings, packages, discovery and every disable pattern are all it needs, so the
//   library still answers "what is installed" before a session exists.
//
// Switching an extension off writes one entry at the scope it came from, the same
// convention `pi config` uses: a package gets `extensions: []`, everything else gets
// a `-path` override in the `extensions` setting. Nothing here executes plugin code.
import {
	DefaultPackageManager,
	getAgentDir,
	type PackageSource,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import {
	EXTENSION_KINDS,
	type ExtensionDiagnostic,
	type ExtensionInfo,
	type ExtensionKind,
	type ExtensionsResponse,
	type ExtensionToggle,
} from "../contract/extensions.ts";
import type { SessionHost } from "./session-host.ts";
import type { LoadExtensionsResult } from "@earendil-works/pi-coding-agent";
import type { ResolvedResource } from "@earendil-works/pi-coding-agent";

export type ExtensionsDeps = {
	host: SessionHost;
};

/** Where a resource came from, as the package manager describes it. */
type Scope = ExtensionInfo["scope"];

export class Extensions {
	readonly #deps: ExtensionsDeps;

	constructor(deps: ExtensionsDeps) {
		this.#deps = deps;
	}

	async describe(): Promise<ExtensionsResponse> {
		const declarations = await this.#declarations();
		const sessionId = this.#deps.host.currentId;
		if (!sessionId) {
			return {
				mode: "declaration",
				extensions: declarations.resources.map((resource) => declaredRow(resource)),
				diagnostics: declarations.diagnostics,
				sessionId: null,
			};
		}

		let loaded: LoadExtensionsResult;
		try {
			loaded = await this.#deps.host.extensions(sessionId);
		} catch {
			return {
				mode: "declaration",
				extensions: declarations.resources.map((resource) => declaredRow(resource)),
				diagnostics: declarations.diagnostics,
				sessionId: null,
			};
		}

		const byPath = new Map(declarations.resources.map((resource) => [pathKey(resource.path), resource]));
		const extensions = loaded.extensions
			// Milo's own inline extensions (approval, browser, tasks, MCP, …) are how the
			// app is built, not something the user installed. They carry no switch either,
			// so a row for them is noise in a library.
			.filter((extension) => kindOf(extension) !== "host")
			.map((extension) => {
				const kind = kindOf(extension);
				const declaration = byPath.get(pathKey(extension.path));
				return {
					name: nameOf(extension, kind),
					kind,
					scope: extension.sourceInfo.scope,
					source: extension.sourceInfo.source,
					path: extension.path.startsWith("<") ? "" : extension.path,
					tools: [...extension.tools.keys()],
					commands: [...extension.commands.keys()],
					hidden: extension.hidden === true,
					enabled: declaration?.enabled ?? true,
					toggle: toggleFor(kind, extension.sourceInfo.scope, declaration !== undefined),
				} satisfies ExtensionInfo;
			});
		extensions.sort((left, right) => {
			const byKind = EXTENSION_KINDS.indexOf(left.kind) - EXTENSION_KINDS.indexOf(right.kind);
			return byKind === 0 ? left.name.localeCompare(right.name) : byKind;
		});
		return {
			mode: "session",
			extensions,
			diagnostics: [...diagnosticsOf(loaded), ...declarations.diagnostics],
			sessionId,
		};
	}

	/** Write the switch's setting, then report the list as it now resolves. */
	async setEnabled(input: ExtensionToggle): Promise<ExtensionsResponse> {
		const settings = this.#settings(await this.#workspace());
		const scope: "user" | "project" = input.scope === "project" ? "project" : "user";
		if (input.kind === "package") {
			setPackageEnabled(settings, input, scope);
		} else {
			await this.#setPathEnabled(settings, input, scope);
		}
		// Writes are queued; the list below must resolve against the file on disk.
		await settings.flush();
		return this.describe();
	}

	/**
	 * `-path` disables an exact path; `+path` forces one back in past a glob exclude.
	 * Both are exact-match overrides, so flipping removes them before adding one.
	 */
	async #setPathEnabled(settings: SettingsManager, input: ExtensionToggle, scope: "user" | "project"): Promise<void> {
		const target = input.kind === "builtin" ? `builtin:${input.name}` : input.path;
		if (!target) throw new Error("这条扩展没有可以过滤的路径。");
		const raw = readPaths(settings, scope).filter((entry) => entry !== `-${target}` && entry !== `+${target}`);
		writePaths(settings, scope, input.enabled ? raw : [...raw, `-${target}`]);
		await settings.flush();
		if (!input.enabled) return;

		// A glob exclude in the same settings may still cover it.
		const after = await this.#declarations();
		const resource = after.resources.find((entry) => pathKey(entry.path) === pathKey(target));
		if (resource && !resource.enabled) {
			writePaths(settings, scope, [...raw, `+${target}`]);
			await settings.flush();
		}
	}

	#settings(cwd: string): SettingsManager {
		return SettingsManager.create(cwd, getAgentDir());
	}

	/**
	 * The workspace to resolve against: the open session's, else the one the page last
	 * looked at. The server's own cwd is the app directory, which is nobody's project.
	 */
	async #workspace(): Promise<string> {
		if (this.#deps.host.currentId) return this.#deps.host.activeCwd;
		try {
			const { sessions, currentId } = await this.#deps.host.list();
			const pick = sessions.find((session) => session.id === currentId) ?? sessions[0];
			if (pick) return pick.cwd;
		} catch {
			// An unreadable session index is not a reason to fail the page.
		}
		return this.#deps.host.activeCwd;
	}

	async #declarations(): Promise<{ resources: ResolvedResource[]; diagnostics: ExtensionDiagnostic[] }> {
		const cwd = await this.#workspace();
		const agentDir = getAgentDir();
		const settings = SettingsManager.create(cwd, agentDir);
		const manager = new DefaultPackageManager({ cwd, agentDir, settingsManager: settings });
		try {
			// `skip` keeps a page load from installing anything: this reports, it never fetches.
			const resolved = await manager.resolve(async () => "skip");
			const diagnostics: ExtensionDiagnostic[] = (resolved.installFailures ?? []).map((failure) => ({
				level: "error",
				message: `${failure.source} 安装失败：${failure.message}`,
			}));
			return { resources: resolved.extensions, diagnostics };
		} catch (error) {
			return {
				resources: [],
				diagnostics: [{ level: "error", message: errorMessage(error) }],
			};
		}
	}
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** A row for a resource that is declared but not loaded: no tools, because nothing ran. */
function declaredRow(resource: ResolvedResource): ExtensionInfo {
	const { metadata, path, enabled } = resource;
	const kind: ExtensionKind = path.startsWith("builtin:")
		? "builtin"
		: metadata.origin === "package"
			? "package"
			: "local";
	return {
		name: kind === "builtin" ? path.slice("builtin:".length) : kind === "package" ? packageName(metadata.source) : localName(path),
		kind,
		scope: metadata.scope,
		source: metadata.source,
		path: kind === "builtin" ? "" : path,
		tools: [],
		commands: [],
		hidden: false,
		enabled,
		toggle: toggleFor(kind, metadata.scope, true),
	};
}

function toggleFor(kind: ExtensionKind, scope: Scope, declared: boolean): ExtensionInfo["toggle"] {
	if (scope === "temporary") return "none";
	if (kind === "host") return "none";
	if (kind === "builtin") return "builtin";
	// A local file discovered by the loader is always declared; a package row is too.
	return declared ? (kind === "package" ? "package" : "path") : "none";
}

function kindOf(extension: { path: string; sourceInfo: { origin: string } }): ExtensionKind {
	if (extension.path.startsWith("builtin:")) return "builtin";
	if (extension.path.startsWith("<inline:")) return "host";
	return extension.sourceInfo.origin === "package" ? "package" : "local";
}

function nameOf(extension: { path: string; sourceInfo: { source: string } }, kind: ExtensionKind): string {
	if (kind === "builtin") return extension.path.slice("builtin:".length);
	if (kind === "host") return extension.path.replace(/^<inline:/, "").replace(/>$/, "");
	if (kind === "package") return packageName(extension.sourceInfo.source);
	return localName(extension.path);
}

function localName(path: string): string {
	const base = path.split(/[\\/]/).pop() ?? path;
	return base.replace(/\.(?:ts|js|mjs|cjs|tsx|jsx)$/i, "");
}

/**
 * `npm:@scope/name@1.2.3` keeps the part a person recognizes; a local directory
 * source becomes its directory name, since the absolute path is already shown below.
 */
function packageName(source: string): string {
	const withoutPrefix = source.replace(/^(?:npm|git|file|https?):/, "");
	const withoutRef = withoutPrefix.replace(/@[^/]*$/, "");
	const isPathLike = /^(?:[a-zA-Z]:[\\/]|\/|\\\\|\.)/.test(withoutRef);
	if (isPathLike) return withoutRef.split(/[\\/]/).filter(Boolean).pop() ?? withoutRef;
	return withoutRef || source;
}

function diagnosticsOf(loaded: LoadExtensionsResult): ExtensionDiagnostic[] {
	const diagnostics: ExtensionDiagnostic[] = loaded.errors.map((entry) => ({
		level: "error",
		message: entry.error,
		path: entry.path,
	}));
	for (const entry of loaded.warnings ?? []) {
		diagnostics.push({ level: "warning", message: entry.warning, path: entry.path });
	}
	return diagnostics;
}

/** Windows compares paths case-insensitively; the loader and the resolver disagree on case. */
function pathKey(path: string): string {
	const normalized = path.replace(/\//g, "\\");
	return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function readPaths(settings: SettingsManager, scope: "user" | "project"): string[] {
	const raw = scope === "project" ? settings.getProjectSettings().extensions : settings.getGlobalSettings().extensions;
	return [...(raw ?? [])];
}

function writePaths(settings: SettingsManager, scope: "user" | "project", paths: string[]): void {
	if (scope === "project") settings.setProjectExtensionPaths(paths);
	else settings.setExtensionPaths(paths);
}

/** A package entry carries the filter: `extensions: []` loads none, no key loads all. */
function setPackageEnabled(
	settings: SettingsManager,
	input: ExtensionToggle,
	scope: "user" | "project",
): void {
	const scoped = scope === "project" ? settings.getProjectSettings().packages : settings.getPackages();
	const current: PackageSource[] = [...(scoped ?? [])];
	const index = current.findIndex((entry) => sourceOf(entry) === input.source);
	if (index < 0) throw new Error(`设置里找不到包 ${input.source}。`);
	const entry = current[index];
	if (entry === undefined) return;
	const next = { ...(typeof entry === "string" ? { source: entry } : entry) };
	if (input.enabled) {
		delete next.extensions;
	} else {
		next.extensions = [];
	}
	const packages = [...current];
	packages[index] = next;
	if (scope === "project") settings.setProjectPackages(packages);
	else settings.setPackages(packages);
}

function sourceOf(entry: PackageSource): string {
	return typeof entry === "string" ? entry : entry.source;
}
