// The right-hand pane while a document is open: a header that names it, a
// renderer picked by kind, and the two actions that always apply (download, new
// tab). Text kinds are fetched once and rendered here; pdf and html are framed.
import { Download, ExternalLink, WrapText, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { UiArtifact } from "../../contract/artifacts.ts";
import { ARTIFACT_BADGES, ARTIFACT_LABELS, ARTIFACT_TINTS, artifactDownloadUrl, artifactOrigin, artifactUrl, formatBytes } from "../lib/artifacts.ts";
import { highlightLines, languageFromPath } from "../lib/highlight.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { CodeTokens } from "./CodeBlock.tsx";
import { Markdown } from "./Markdown.tsx";

/** Text above this many lines is cut with a note; a panel is for reading, not scrolling forever. */
const MAX_LINES = 1500;
/** Table rows kept; a 1248-row csv renders its head and says how many rows are left. */
const MAX_ROWS = 200;
const MAX_COLUMNS = 30;

type Loaded = { state: "loading" } | { state: "error"; message: string } | { state: "text"; text: string };

function useText(url: string, enabled: boolean): Loaded {
	const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
	useEffect(() => {
		if (!enabled) return;
		let live = true;
		setLoaded({ state: "loading" });
		fetch(url)
			.then(async (response) => {
				if (!response.ok) throw new Error(`${response.status}`);
				return await response.text();
			})
			.then((text) => {
				if (live) setLoaded({ state: "text", text });
			})
			.catch((cause: unknown) => {
				if (live) setLoaded({ state: "error", message: cause instanceof Error ? cause.message : String(cause) });
			});
		return () => {
			live = false;
		};
	}, [url, enabled]);
	return loaded;
}

function splitLines(text: string): { lines: string[]; truncated: number } {
	const all = text.split("\n");
	if (all.length <= MAX_LINES) return { lines: all, truncated: 0 };
	return { lines: all.slice(0, MAX_LINES), truncated: all.length - MAX_LINES };
}

/** One cell table body: a csv/tsv file as the panel's table renderer shows it. */
function parseDelimited(text: string, separator: string): string[][] {
	return text
		.split(/\r?\n/)
		.filter((line) => line.length > 0)
		.slice(0, MAX_ROWS + 1)
		.map((line) => line.split(separator).slice(0, MAX_COLUMNS));
}

function TableView({ text, tsv }: { text: string; tsv: boolean }) {
	const rows = useMemo(() => parseDelimited(text, tsv ? "\t" : ","), [text, tsv]);
	const [head, ...body] = rows;
	if (!head) return <Empty message="表格是空的。" />;
	return (
		<div className="min-h-0 flex-1 overflow-auto">
			<table className="w-full border-collapse text-[11px] leading-4">
				<thead>
					<tr>
						{head.map((cell, index) => (
							<th
								key={index}
								className="sticky top-0 border-b border-border bg-secondary/60 px-2 py-1.5 text-left font-semibold text-muted-foreground"
							>
								{cell}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{body.map((row, index) => (
						<tr key={index}>
							{row.map((cell, cellIndex) => (
								<td
									key={cellIndex}
									className={cn(
										"border-b border-border/60 px-2 py-1.5",
										/^-?\d+(\.\d+)?$/.test(cell.trim()) && "text-right font-mono text-[10.5px] tabular-nums",
									)}
								>
									{cell}
								</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function CodeView({ text, wrap, language }: { text: string; wrap: boolean; language: string | null }) {
	const { lines, truncated } = useMemo(() => splitLines(text), [text]);
	// Highlighted before the line split: a token may span lines, and tokenizing
	// per line would lose every comment that wraps.
	const highlighted = useMemo(() => highlightLines(text, language), [text, language]);
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<pre
				className={cn(
					"min-h-0 flex-1 overflow-auto p-3 font-mono text-[10.5px] leading-[17px]",
					wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre",
				)}
			>
				{lines.map((line, index) => (
					<div key={index} className="grid grid-cols-[24px_1fr] gap-2">
						<span className="select-none text-right text-muted-foreground/50">{index + 1}</span>
						<span className="min-w-0">
							{highlighted ? <CodeTokens tokens={highlighted[index] ?? []} /> : line || " "}
						</span>
					</div>
				))}
			</pre>
			{truncated > 0 ? <Footer>只显示前 {MAX_LINES} 行，还有 {truncated} 行。</Footer> : null}
		</div>
	);
}

function JsonView({ text }: { text: string }) {
	const pretty = useMemo(() => {
		// jsonl: pretty-print each record on its own line group.
		const trimmed = text.trim();
		if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
			try {
				return JSON.stringify(JSON.parse(trimmed), null, 2);
			} catch {
				// Fall through: an unparsable file is still worth showing as text.
			}
		}
		return trimmed
			.split(/\r?\n/)
			.map((line) => {
				try {
					return JSON.stringify(JSON.parse(line), null, 2);
				} catch {
					return line;
				}
			})
			.join("\n");
	}, [text]);
	return <CodeView text={pretty} wrap language="json" />;
}

/** Formats with no in-page renderer: say so, and hand over the file. */
function DownloadOnly({ artifact }: { artifact: UiArtifact }) {
	const sessionId = useStore((state) => state.sessionId);
	return (
		<div className="min-h-0 flex-1 overflow-auto p-4">
			<div className="rounded-[10px] border border-dashed border-border p-3 text-[11.5px] leading-5 text-muted-foreground">
				<b className="mb-1 block text-[12px] text-foreground">这个格式只能在本地打开</b>
				{artifact.kind === "office"
					? "docx / pptx 不内置渲染。"
					: "这个文件不是文本，页面里没有对应的渲染器。"}
				需要行内预览时再单独接一个转换服务。
			</div>
			<a
				href={artifactDownloadUrl(sessionId, artifact)}
				className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-[11.5px] text-foreground transition-colors hover:bg-secondary/70"
			>
				<Download className="size-3.5" />
				下载 {artifact.title}
			</a>
		</div>
	);
}

function Empty({ message }: { message: string }) {
	return <div className="p-4 text-[11.5px] leading-5 text-muted-foreground">{message}</div>;
}

function Footer({ children }: { children: ReactNode }) {
	return (
		<div className="border-t border-border/60 px-3 py-1.5 text-[10.5px] leading-4 text-muted-foreground">{children}</div>
	);
}

/** What the panel shows once the header is drawn. */
function Body({ artifact, url, wrap }: { artifact: UiArtifact; url: string; wrap: boolean }) {
	// Image, pdf, and html carry their own document model; everything else is read
	// as text, which is what decides whether a fetch makes sense at all.
	const framed = artifact.kind === "image" || artifact.kind === "pdf" || artifact.kind === "html";
	const readable = !framed && (artifact.kind !== "unknown" || artifact.mime.startsWith("text/"));
	const loaded = useText(url, readable);

	if (artifact.kind === "image") {
		return (
			<div className="grid min-h-0 flex-1 place-items-center overflow-auto bg-secondary/30 p-3">
				<img src={url} alt={artifact.title} className="max-h-full max-w-full rounded-[8px] object-contain" />
			</div>
		);
	}
	if (artifact.kind === "pdf" || artifact.kind === "html") {
		return (
			<iframe
				title={artifact.title}
				src={url}
				sandbox={artifact.kind === "html" ? "" : undefined}
				className="min-h-0 w-full flex-1 border-0 bg-surface"
			/>
		);
	}
	// No in-page renderer: docx/pptx, and binaries whose bytes are not text.
	if (!readable) return <DownloadOnly artifact={artifact} />;

	if (loaded.state === "loading") return <Empty message="正在读取…" />;
	if (loaded.state === "error") {
		return <Empty message={`读不到这个文件（${loaded.message}）。它可能已被移动或删除，仍然可以直接下载。`} />;
	}
	switch (artifact.kind) {
		case "markdown":
			return (
				<div className="min-h-0 flex-1 overflow-auto px-4 py-3">
					<Markdown text={loaded.text} />
				</div>
			);
		case "table":
			return <TableView text={loaded.text} tsv={artifact.mime.includes("tab-separated")} />;
		case "json":
			return <JsonView text={loaded.text} />;
		default:
			// code and plain text read the same way; jsonl and unknown text land here
			// too, and the file's own extension decides whether to highlight it.
			return <CodeView text={loaded.text} wrap={wrap} language={languageFromPath(artifact.title)} />;
	}
}

/**
 * The open document. Everything it needs is on the artifact; the store only
 * keeps which one is open, so a reload rebuilds both from the snapshot.
 */
export function ArtifactPreview({ artifact }: { artifact: UiArtifact }) {
	const sessionId = useStore((state) => state.sessionId);
	const closeArtifact = useStore((state) => state.closeArtifact);
	const [wrap, setWrap] = useState(false);
	const url = artifactUrl(sessionId, artifact);
	const size = formatBytes(artifact.size);
	const canWrap = artifact.kind === "code" || artifact.kind === "text" || artifact.kind === "json";

	return (
		<div className="flex h-full min-h-0 flex-col bg-surface">
			<div className="flex items-center gap-2 border-b border-border/70 px-3 py-2.5">
				<span
					className={cn(
						"grid size-[22px] flex-none place-items-center rounded-[7px] font-mono text-[8.5px] font-bold tracking-[0.02em] text-white/90",
						ARTIFACT_TINTS[artifact.kind],
					)}
				>
					{ARTIFACT_BADGES[artifact.kind]}
				</span>
				<div className="min-w-0 flex-1">
					<div className="truncate text-[12.5px] font-semibold leading-4 tracking-[-0.01em]">{artifact.title}</div>
					<div className="truncate text-[10.5px] leading-[14px] text-muted-foreground">
						{ARTIFACT_LABELS[artifact.kind]}
						{size ? ` · ${size}` : ""} · {artifactOrigin(artifact)}
					</div>
				</div>
				{canWrap ? (
					<button
						type="button"
						aria-pressed={wrap}
						aria-label="折行"
						title={wrap ? "不折行" : "折行"}
						onClick={() => setWrap((value) => !value)}
						className={cn(
							"grid size-6 place-items-center rounded-[7px] transition-colors",
							wrap ? "bg-secondary text-foreground" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
						)}
					>
						<WrapText className="size-3.5" />
					</button>
				) : null}
				<a
					href={artifactDownloadUrl(sessionId, artifact)}
					download={artifact.file.scope === "workspace" ? artifact.title : undefined}
					aria-label="下载"
					title="下载"
					className="grid size-6 place-items-center rounded-[7px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
				>
					<Download className="size-3.5" />
				</a>
				<a
					href={url}
					target="_blank"
					rel="noreferrer"
					aria-label="在新窗口打开"
					title="在新窗口打开"
					className="grid size-6 place-items-center rounded-[7px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
				>
					<ExternalLink className="size-3.5" />
				</a>
				<button
					type="button"
					aria-label="关闭预览"
					title="关闭预览"
					onClick={closeArtifact}
					className="grid size-6 place-items-center rounded-[7px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
				>
					<X className="size-3.5" />
				</button>
			</div>
			<Body artifact={artifact} url={url} wrap={wrap} />
		</div>
	);
}
