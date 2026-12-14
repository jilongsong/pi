// `preview_file`: the agent hands the page a document to render beside the
// conversation. The registration rides in the tool result, so it survives
// reloads, forks, and exports without a separate index.
import type { InlineExtension } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { ARTIFACT_KINDS, type ArtifactKind, type ArtifactPayload, type ArtifactFile } from "../../contract/artifacts.ts";
import { describeArtifact, kindOf, mimeOf, resolveWorkspaceFile } from "../artifacts.ts";

const DESCRIPTION = [
	"Register a file so the user can read it: the page shows a card under your message and renders the document in its side panel.",
	"Call it after you write or export something worth reading (a markdown report, a csv table, a chart image, a pdf).",
	"Images are shown inline in the conversation; everything else opens in the panel.",
	"Use `path` for a file inside the workspace, or `url` for an http(s) address you published.",
	"`kind` overrides the renderer that the file extension would pick.",
].join(" ");

function basenameOf(target: string): string {
	const withoutQuery = target.split("?")[0]?.split("#")[0] ?? target;
	const parts = withoutQuery.split(/[/\\]/).filter(Boolean);
	return parts[parts.length - 1] ?? target;
}

/** Resolve the two accepted inputs into one file reference, or a message for the model. */
function fileOf(params: { path?: string; url?: string }, cwd: string): { file: ArtifactFile; name: string; size?: number } {
	const path = params.path?.trim();
	const url = params.url?.trim();
	if (path && url) throw new Error("path 和 url 只能给一个。");
	if (!path && !url) throw new Error("需要 path（工作区里的文件）或 url（http(s) 地址）。");
	if (path) {
		const resolved = resolveWorkspaceFile(cwd, path);
		if (!resolved.ok) throw new Error(resolved.message);
		return { file: { scope: "workspace", path: resolved.relativePath }, name: basenameOf(resolved.relativePath), size: resolved.size };
	}
	const target = url ?? "";
	if (!/^https?:\/\//i.test(target)) throw new Error("url 只接受 http(s) 地址。");
	return { file: { scope: "external", url: target }, name: basenameOf(target) || "外部文档" };
}

/** Registers `preview_file`, which records one {@link ArtifactPayload} per call. */
export function createPreviewExtension(): InlineExtension {
	return {
		name: "preview",
		factory(pi) {
			pi.registerTool({
				name: "preview_file",
				label: "预览文件",
				description: DESCRIPTION,
				parameters: Type.Object({
					path: Type.Optional(
						Type.String({ description: "Path inside the workspace, absolute or relative to it." }),
					),
					url: Type.Optional(Type.String({ description: "An http(s) URL the user can open." })),
					title: Type.Optional(Type.String({ description: "Card title. Defaults to the file name." })),
					kind: Type.Optional(
						Type.Union(
							ARTIFACT_KINDS.map((kind) => Type.Literal(kind)),
							{ description: "Renderer override; defaults to the one the extension maps to." },
						),
					),
				}),
				async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
					const resolved = fileOf(params, ctx.cwd);
					const kind = (params.kind as ArtifactKind | undefined) ?? kindOf(resolved.name);
					const payload: ArtifactPayload = {
						title: params.title?.trim() || resolved.name,
						kind,
						mime: resolved.file.scope === "workspace" ? mimeOf(resolved.name) : mimeOf(resolved.name) || "text/html",
						...(resolved.size === undefined ? {} : { size: resolved.size }),
						file: resolved.file,
					};
					return {
						content: [{ type: "text" as const, text: describeArtifact(payload) }],
						details: { artifact: payload },
					};
				},
			});
		},
	};
}
