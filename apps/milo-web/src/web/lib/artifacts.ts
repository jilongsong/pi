// What the page needs to know about a registered document: the URL to fetch it
// from, the label for its kind, and the badge that identifies it at a glance.
import type { ArtifactKind, UiArtifact } from "../../contract/artifacts.ts";

/** Where the document's bytes are; workspace files go through the session's file route. */
export function artifactUrl(sessionId: string, artifact: UiArtifact): string {
	if (artifact.file.scope === "external") return artifact.file.url;
	return `/api/v1/sessions/${encodeURIComponent(sessionId)}/files?path=${encodeURIComponent(artifact.file.path)}`;
}

/** The same file, forced to download instead of rendering in the panel. */
export function artifactDownloadUrl(sessionId: string, artifact: UiArtifact): string {
	const url = artifactUrl(sessionId, artifact);
	return artifact.file.scope === "workspace" ? `${url}&download=1` : url;
}

/** Display path: the workspace-relative path, or the URL's host. */
export function artifactOrigin(artifact: UiArtifact): string {
	if (artifact.file.scope === "workspace") return artifact.file.path;
	try {
		return new URL(artifact.file.url).host;
	} catch {
		return artifact.file.url;
	}
}

export const ARTIFACT_LABELS: Record<ArtifactKind, string> = {
	image: "图片",
	markdown: "Markdown",
	code: "代码",
	table: "表格",
	json: "JSON",
	pdf: "PDF",
	html: "网页",
	office: "文档",
	text: "文本",
	unknown: "文件",
};

/** Two or three letters, so the badge reads at 9px. */
export const ARTIFACT_BADGES: Record<ArtifactKind, string> = {
	image: "IMG",
	markdown: "MD",
	code: "</>",
	table: "CSV",
	json: "{}",
	pdf: "PDF",
	html: "WEB",
	office: "DOC",
	text: "TXT",
	unknown: "BIN",
};

/** Badge colours; the same tint marks the card thumbnail and the drawer dots. */
export const ARTIFACT_TINTS: Record<ArtifactKind, string> = {
	image: "bg-[rgb(122_78_168)]",
	markdown: "bg-[rgb(74_85_104)]",
	code: "bg-[rgb(47_111_79)]",
	table: "bg-[rgb(47_93_138)]",
	json: "bg-[rgb(92_92_102)]",
	pdf: "bg-[rgb(192_57_43)]",
	html: "bg-[rgb(60_90_140)]",
	office: "bg-[rgb(138_106_47)]",
	text: "bg-[rgb(110_110_115)]",
	unknown: "bg-[rgb(140_140_145)]",
};

/** "12 KB", "820 KB", or nothing for an external URL we cannot stat. */
export function formatBytes(size: number | undefined): string | undefined {
	if (size === undefined || size < 0) return undefined;
	if (size < 1024) return `${size} B`;
	if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
	if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
	return `${(size / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** The card's second line: kind plus size, the same words the panel header uses. */
export function artifactSubtitle(artifact: UiArtifact): string {
	const size = formatBytes(artifact.size);
	return size ? `${ARTIFACT_LABELS[artifact.kind]} · ${size}` : ARTIFACT_LABELS[artifact.kind];
}
