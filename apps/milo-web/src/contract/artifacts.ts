// Documents the agent registers for the page to render.
//
// The transcript is the store: `preview_file` records one small payload in its
// tool result `details`, so a reload, a fork, or an exported session carries the
// registration without a second index. The page picks a renderer by `kind` and
// never guesses from a URL.
import { z } from "zod";

export const ARTIFACT_KINDS = [
	"image",
	"markdown",
	"code",
	"table",
	"json",
	"pdf",
	"html",
	"office",
	"text",
	"unknown",
] as const;
export const artifactKindSchema = z.enum(ARTIFACT_KINDS);
export type ArtifactKind = z.infer<typeof artifactKindSchema>;

/** A workspace path stays relative and free of `..`, so a stored payload cannot point outside it. */
function isInsideRelative(path: string): boolean {
	if (path.startsWith("/") || path.startsWith("\\") || /^[a-zA-Z]:/.test(path)) return false;
	return !path.split(/[/\\]/).includes("..");
}

/**
 * Where the bytes are. A workspace file is served by the host, confined to the
 * session's cwd; an external URL is used as-is and must be http(s).
 */
export const artifactFileSchema = z.discriminatedUnion("scope", [
	z.object({
		scope: z.literal("workspace"),
		path: z.string().min(1).refine(isInsideRelative, "工作区路径必须是相对路径，且不能包含 .."),
	}),
	z.object({
		scope: z.literal("external"),
		url: z.string().refine((value) => /^https?:\/\//i.test(value), "只接受 http(s) 地址"),
	}),
]);
export type ArtifactFile = z.infer<typeof artifactFileSchema>;

/** What the tool records in `details.artifact`; the projection adds the tool call id. */
export const artifactPayloadSchema = z.object({
	title: z.string().min(1).max(200),
	kind: artifactKindSchema,
	mime: z.string().min(1),
	/** Bytes, when the tool could stat them; an external URL has no size. */
	size: z.number().int().nonnegative().optional(),
	file: artifactFileSchema,
});
export type ArtifactPayload = z.infer<typeof artifactPayloadSchema>;

/** One registered document as the page receives it, keyed by the call that registered it. */
export const uiArtifactSchema = artifactPayloadSchema.extend({
	toolCallId: z.string().min(1),
});
export type UiArtifact = z.infer<typeof uiArtifactSchema>;
