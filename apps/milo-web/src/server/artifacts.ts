// Turning a file into something the page can render.
//
// Two decisions live here: which renderer a file maps to (by extension, with an
// explicit override from the tool), and which workspace files the host is
// willing to serve at all (the session's cwd, symlinks resolved).
import { realpathSync, statSync } from "node:fs";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import {
	type ArtifactKind,
	type ArtifactPayload,
	artifactPayloadSchema,
	type UiArtifact,
} from "../contract/artifacts.ts";

const KIND_BY_EXTENSION: Record<string, ArtifactKind> = {
	// Images render inline in the thread, never as a card.
	".png": "image",
	".jpg": "image",
	".jpeg": "image",
	".gif": "image",
	".webp": "image",
	".avif": "image",
	".bmp": "image",
	".svg": "image",
	// Prose.
	".md": "markdown",
	".mdx": "markdown",
	".markdown": "markdown",
	// Code and configuration.
	".ts": "code",
	".tsx": "code",
	".js": "code",
	".jsx": "code",
	".mjs": "code",
	".cjs": "code",
	".py": "code",
	".go": "code",
	".rs": "code",
	".java": "code",
	".kt": "code",
	".c": "code",
	".h": "code",
	".cpp": "code",
	".cs": "code",
	".rb": "code",
	".php": "code",
	".swift": "code",
	".sh": "code",
	".ps1": "code",
	".sql": "code",
	".css": "code",
	".scss": "code",
	".html": "html",
	".htm": "html",
	".vue": "code",
	".svelte": "code",
	// Data.
	".csv": "table",
	".tsv": "table",
	".xlsx": "table",
	".xls": "table",
	".json": "json",
	".jsonl": "json",
	".ndjson": "json",
	// Documents.
	".pdf": "pdf",
	".doc": "office",
	".docx": "office",
	".ppt": "office",
	".pptx": "office",
	".odt": "office",
	".rtf": "office",
	// Plain text.
	".txt": "text",
	".log": "text",
	".yaml": "text",
	".yml": "text",
	".toml": "text",
	".ini": "text",
	".env": "text",
};

const MIME_BY_EXTENSION: Record<string, string> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".avif": "image/avif",
	".bmp": "image/bmp",
	".svg": "image/svg+xml",
	".md": "text/markdown; charset=utf-8",
	".mdx": "text/markdown; charset=utf-8",
	".markdown": "text/markdown; charset=utf-8",
	".html": "text/html; charset=utf-8",
	".htm": "text/html; charset=utf-8",
	".csv": "text/csv; charset=utf-8",
	".tsv": "text/tab-separated-values; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".jsonl": "application/x-ndjson; charset=utf-8",
	".ndjson": "application/x-ndjson; charset=utf-8",
	".pdf": "application/pdf",
	".doc": "application/msword",
	".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	".xls": "application/vnd.ms-excel",
	".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	".ppt": "application/vnd.ms-powerpoint",
	".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
	".odt": "application/vnd.oasis.opendocument.text",
	".rtf": "application/rtf",
};

/** Extensions the panel renders as text, so a wrong mime would still be readable. */
const TEXT_KINDS: ReadonlySet<ArtifactKind> = new Set(["markdown", "code", "table", "json", "html", "text"]);

/** The renderer a file maps to. Unknown extensions stay unknown, not "text". */
export function kindOf(path: string): ArtifactKind {
	return KIND_BY_EXTENSION[extname(path).toLowerCase()] ?? "unknown";
}

/** The mime the host serves a file with; text kinds are always UTF-8. */
export function mimeOf(path: string): string {
	const extension = extname(path).toLowerCase();
	const known = MIME_BY_EXTENSION[extension];
	if (known) return known;
	return TEXT_KINDS.has(kindOf(path)) ? "text/plain; charset=utf-8" : "application/octet-stream";
}

/** True for kinds the page can read as text in a fetch, instead of framing them. */
export function isTextKind(kind: ArtifactKind): boolean {
	return TEXT_KINDS.has(kind);
}

export type ResolvedFile =
	| { ok: true; absolutePath: string; relativePath: string; size: number }
	| { ok: false; message: string };

/**
 * Resolve a path the model named against the session cwd.
 *
 * The page fetches it back through the host, so this is the only place that
 * decides what a session may serve: anything outside the cwd, a directory, or a
 * symlink that leaves the cwd is refused here rather than at the route.
 */
export function resolveWorkspaceFile(cwd: string, path: string): ResolvedFile {
	const root = safeRealPath(cwd);
	if (!root) return { ok: false, message: `工作区不存在：${cwd}` };
	const target = isAbsolute(path) ? resolve(path) : resolve(root, path);
	let real: string;
	try {
		real = realpathSync(target);
	} catch {
		return { ok: false, message: `找不到文件：${path}` };
	}
	if (real !== root && !real.startsWith(`${root}${sep}`)) {
		return { ok: false, message: `只能预览工作区里的文件：${path}` };
	}
	let stats: ReturnType<typeof statSync>;
	try {
		stats = statSync(real);
	} catch {
		return { ok: false, message: `读不到文件：${path}` };
	}
	if (stats.isDirectory()) return { ok: false, message: `这是一个目录，不是文件：${path}` };
	// Display path uses forward slashes so the page shows one spelling on every OS.
	return {
		ok: true,
		absolutePath: real,
		relativePath: relative(root, real).split(sep).join("/"),
		size: stats.size,
	};
}

function safeRealPath(path: string): string | null {
	try {
		return realpathSync(path);
	} catch {
		return null;
	}
}

/** Validate what a tool result carried; a hand-edited transcript must not inject a renderer. */
export function artifactFromDetails(details: unknown, toolCallId: string): UiArtifact | null {
	if (!details || typeof details !== "object") return null;
	const payload = (details as { artifact?: unknown }).artifact;
	const parsed = artifactPayloadSchema.safeParse(payload);
	if (!parsed.success) return null;
	return { toolCallId, ...parsed.data };
}

/** One-line summary the model reads back, so it knows the page shows the file. */
export function describeArtifact(payload: ArtifactPayload): string {
	const where = payload.file.scope === "workspace" ? payload.file.path : payload.file.url;
	return `已登记预览：${payload.title}（${payload.kind}，${where}）。用户可以在右侧面板查看。`;
}
