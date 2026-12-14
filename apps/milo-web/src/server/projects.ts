// The project registry: which directories the sidebar shows, which one new
// sessions default to, and the session the page last opened. A project is
// identified by its normalized absolute path; sessions stay in the kernel's
// per-cwd session directory and are never moved or deleted here.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

const projectRecordSchema = z.object({
	path: z.string().min(1),
	name: z.string().min(1),
	pinned: z.boolean(),
	addedAt: z.number(),
	lastUsedAt: z.number(),
});
export type ProjectRecord = z.infer<typeof projectRecordSchema>;

const projectsFileSchema = z.object({
	version: z.literal(1),
	defaultPath: z.string().nullable(),
	lastSessionId: z.string().nullable(),
	projects: z.array(projectRecordSchema),
});
type ProjectsFile = z.infer<typeof projectsFileSchema>;

export type DiscoveredDirectory = {
	path: string;
	sessionCount: number;
	lastUsedAt: number;
};

/** Two spellings of the same Windows path are the same project. */
export function pathKey(path: string): string {
	const absolute = resolve(path);
	return process.platform === "win32" ? absolute.toLowerCase() : absolute;
}

function freshFile(): ProjectsFile {
	return { version: 1, defaultPath: null, lastSessionId: null, projects: [] };
}

function readFile(path: string): ProjectsFile | null {
	if (!existsSync(path)) return null;
	try {
		const parsed = projectsFileSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
		return parsed.success ? parsed.data : null;
	} catch {
		// A truncated or hand-edited file must not keep the app from starting.
		return null;
	}
}

export class ProjectsStore {
	readonly #file: string;
	#data: ProjectsFile = freshFile();

	constructor(file = join(getAgentDir(), "milo-web", "projects.json")) {
		this.#file = file;
	}

	/**
	 * Load the registry, or seed it with `seedPath` the first time. The seed is
	 * the server's MILO_WEB_CWD, so an existing desktop install keeps the
	 * directory it already opens with.
	 */
	load(seedPath: string): void {
		const loaded = readFile(this.#file);
		if (loaded) {
			this.#data = loaded;
		} else {
			this.#data = freshFile();
			const seeded = resolve(seedPath);
			this.#data.projects.push({
				path: seeded,
				name: basename(seeded) || seeded,
				pinned: false,
				addedAt: Date.now(),
				lastUsedAt: Date.now(),
			});
			this.#data.defaultPath = seeded;
		}
		this.#repair(resolve(seedPath));
		this.#save();
	}

	get defaultPath(): string | null {
		return this.#data.defaultPath;
	}

	get lastSessionId(): string | null {
		return this.#data.lastSessionId;
	}

	list(): ProjectRecord[] {
		return [...this.#data.projects];
	}

	find(path: string): ProjectRecord | undefined {
		const key = pathKey(path);
		return this.#data.projects.find((project) => pathKey(project.path) === key);
	}

	/** Add a directory once; an existing path keeps its name, pin, and use time. */
	add(path: string, name?: string): ProjectRecord {
		const absolute = resolve(path);
		const stats = statSync(absolute, { throwIfNoEntry: false });
		if (!stats) throw new Error(`工作区不存在：${absolute}`);
		if (!stats.isDirectory()) throw new Error(`工作区不是目录：${absolute}`);
		const existing = this.find(absolute);
		if (existing) {
			this.touch(existing.path);
			return existing;
		}
		const record: ProjectRecord = {
			path: absolute,
			name: name?.trim() || basename(absolute) || absolute,
			pinned: false,
			addedAt: Date.now(),
			lastUsedAt: Date.now(),
		};
		this.#data.projects.push(record);
		if (this.#data.defaultPath === null) this.#data.defaultPath = absolute;
		this.#save();
		return record;
	}

	update(path: string, patch: { name?: string; pinned?: boolean; makeDefault?: boolean }): ProjectRecord {
		const project = this.#require(path);
		if (patch.name !== undefined) project.name = patch.name.trim();
		if (patch.pinned !== undefined) project.pinned = patch.pinned;
		if (patch.makeDefault) this.#data.defaultPath = project.path;
		this.#save();
		return project;
	}

	/** Remove a directory from the sidebar only; its sessions stay on disk. */
	remove(path: string): void {
		const key = pathKey(path);
		if (!this.#data.projects.some((project) => pathKey(project.path) === key)) {
			throw new Error(`未添加的工作空间：${resolve(path)}`);
		}
		if (this.#data.projects.length <= 1) {
			throw new Error("至少保留一个工作空间。");
		}
		this.#data.projects = this.#data.projects.filter((project) => pathKey(project.path) !== key);
		if (this.#data.defaultPath && pathKey(this.#data.defaultPath) === key) {
			const next = this.#data.projects[0];
			this.#data.defaultPath = next ? next.path : null;
		}
		this.#save();
	}

	setDefault(path: string): void {
		const project = this.#require(path);
		this.#data.defaultPath = project.path;
		this.#save();
	}

	/** Record a project as recently used without rewriting the file on every keystroke. */
	touch(path: string): void {
		const project = this.find(path);
		if (!project) return;
		const now = Date.now();
		if (now - project.lastUsedAt < 60_000) return;
		project.lastUsedAt = now;
		this.#save();
	}

	setLastSessionId(id: string | null): void {
		if (this.#data.lastSessionId === id) return;
		this.#data.lastSessionId = id;
		this.#save();
	}

	#require(path: string): ProjectRecord {
		const project = this.find(path);
		if (!project) throw new Error(`未添加的工作空间：${resolve(path)}`);
		return project;
	}

	/** Drop projects whose directory disappeared and keep the default inside the list. */
	#repair(seedPath: string): void {
		this.#data.projects = this.#data.projects.filter((project) => existsSync(project.path));
		if (this.#data.projects.length === 0) {
			this.#data.projects.push({
				path: seedPath,
				name: basename(seedPath) || seedPath,
				pinned: false,
				addedAt: Date.now(),
				lastUsedAt: Date.now(),
			});
		}
		const defaultPath = this.#data.defaultPath;
		if (!defaultPath || !this.#data.projects.some((project) => pathKey(project.path) === pathKey(defaultPath))) {
			this.#data.defaultPath = this.#data.projects[0]?.path ?? null;
		}
	}

	#save(): void {
		mkdirSync(dirname(this.#file), { recursive: true });
		writeFileSync(this.#file, `${JSON.stringify(this.#data, null, "\t")}\n`);
	}
}

/**
 * Directories under the kernel's sessions root that are not registered yet.
 * Only the newest session header in each directory is read, so this stays
 * cheap even when the machine has used pi in many projects.
 */
export function discoverSessionDirectories(
	knownPaths: readonly string[],
	limit = 20,
	sessionsRoot = join(getAgentDir(), "sessions"),
): DiscoveredDirectory[] {
	if (!existsSync(sessionsRoot)) return [];
	const known = new Set(knownPaths.map(pathKey));
	const found = new Map<string, DiscoveredDirectory>();
	for (const entry of readdirSync(sessionsRoot, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const directory = join(sessionsRoot, entry.name);
		let files: string[];
		try {
			files = readdirSync(directory)
				.filter((file) => file.endsWith(".jsonl"))
				.sort((left, right) => right.localeCompare(left));
		} catch {
			continue;
		}
		const newest = files[0];
		if (!newest) continue;
		const header = readSessionHeader(join(directory, newest));
		if (!header || !header.cwd) continue;
		const key = pathKey(header.cwd);
		if (known.has(key) || found.has(key)) continue;
		found.set(key, {
			path: header.cwd,
			sessionCount: files.length,
			lastUsedAt: header.timestamp ?? 0,
		});
	}
	return [...found.values()]
		.sort((left, right) => right.lastUsedAt - left.lastUsedAt)
		.slice(0, limit);
}

/** A session file's first line is its header; 4 KiB covers the current shape with room. */
function readSessionHeader(path: string): { cwd: string; timestamp: number } | null {
	let descriptor: number | undefined;
	try {
		descriptor = openSync(path, "r");
		const buffer = Buffer.alloc(4096);
		const read = readSync(descriptor, buffer, 0, buffer.length, 0);
		const line = buffer.subarray(0, read).toString("utf8").split("\n")[0];
		const parsed = JSON.parse(line ?? "") as { type?: unknown; cwd?: unknown; timestamp?: unknown };
		if (parsed.type !== "session" || typeof parsed.cwd !== "string") return null;
		const recorded =
			typeof parsed.timestamp === "number" ? parsed.timestamp : Date.parse(String(parsed.timestamp ?? ""));
		return {
			cwd: resolve(parsed.cwd),
			timestamp: Number.isFinite(recorded) && recorded > 0 ? recorded : statSync(path).mtimeMs,
		};
	} catch {
		// A half-written header is not a reason to fail the whole scan.
		return null;
	} finally {
		if (descriptor !== undefined) closeSync(descriptor);
	}
}
