// A run of tool calls rendered as a live log, not as cards: one summary line per
// group and one line per step. Everything stays folded while it works — the
// header carries the running step — and any row or group opens on click. Rows
// speak in verbs (读取/运行/修改) so one line covers file edits, shell commands,
// MCP calls and tools added later.
import { Check, ChevronRight, Copy, SquareTerminal } from "lucide-react";
import { useEffect, useState } from "react";
import type { UiImage } from "../../contract/events.ts";
import { imageSource } from "../lib/attachments.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";

export type ToolStep = {
	id: string;
	name: string;
	/** Path, command or query, already flattened to one line. */
	target: string;
	state: "running" | "ok" | "error";
	durationMs?: number;
	output?: string;
	/** Unified diff for file-changing tools. */
	patch?: string;
	/** Images the tool returned: a screenshot, a rendered chart. */
	images?: UiImage[];
};

const VERBS: Record<string, string> = {
	read: "读取",
	read_file: "读取",
	write: "写入",
	write_file: "写入",
	edit: "修改",
	multi_edit: "修改",
	apply_patch: "修改",
	bash: "运行",
	powershell: "运行",
	shell: "运行",
	grep: "搜索",
	search: "搜索",
	preview_file: "预览",
	find: "查找",
	ls: "列出",
	list: "列出",
	list_dir: "列出",
	web_search: "搜索网页",
	web_fetch: "抓取",
	fetch: "抓取",
	task: "委派",
	browser_open: "打开网页",
	browser_navigate: "浏览",
	browser_history: "浏览",
	browser_list_tabs: "列出标签",
	browser_open_tab: "新建标签",
	browser_close_tab: "关闭标签",
	browser_switch_tab: "切换标签",
	browser_snapshot: "读取页面",
	browser_get_text: "读取正文",
	browser_read: "读取正文",
	browser_click: "点击",
	browser_type: "输入",
	browser_press_key: "按键",
	browser_select_option: "选择",
	browser_hover: "悬停",
	browser_scroll: "滚动",
	browser_wait_for: "等待",
	browser_screenshot: "截图",
	browser_evaluate: "执行脚本",
	browser_console: "查看控制台",
	browser_network: "查看网络",
	browser_dialogs: "查看弹窗",
	browser_set_dialog_policy: "设置弹窗策略",
};

function verbOf(name: string): string {
	if (name.startsWith("mcp__")) return "调用";
	return VERBS[name] ?? name;
}

function formatDuration(ms: number): string {
	return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

/** More than this and the diff stops being evidence and becomes payload. */
const MAX_DIFF_LINES = 400;

function diffKind(line: string): "hunk" | "add" | "del" | "meta" | "ctx" {
	if (line.startsWith("@@")) return "hunk";
	if (line.startsWith("+++") || line.startsWith("---")) return "meta";
	if (line.startsWith("+")) return "add";
	if (line.startsWith("-")) return "del";
	return "ctx";
}

/** Added/removed counts, for the row summary instead of a full diff. */
function patchStats(patch: string): { added: number; removed: number } {
	let added = 0;
	let removed = 0;
	for (const line of patch.split("\n")) {
		if (line.startsWith("+++") || line.startsWith("---")) continue;
		if (line.startsWith("+")) added += 1;
		else if (line.startsWith("-")) removed += 1;
	}
	return { added, removed };
}

function Diff({ patch }: { patch: string }) {
	const lines = patch.split("\n");
	const shown = lines.slice(0, MAX_DIFF_LINES);
	return (
		<div className="mt-1.5 overflow-auto rounded-lg border border-border bg-background">
			{shown.map((line, index) => {
				const kind = diffKind(line);
				const text = kind === "add" || kind === "del" ? line.slice(1) : line;
				return (
					<div
						// Diff lines are positional by nature; the index is the only stable key.
						key={index}
						className={cn(
							"flex gap-2 whitespace-pre px-2.5 font-mono text-[11.5px] leading-[19px]",
							kind === "add" && "bg-[#34c759]/12",
							kind === "del" && "bg-[#ff3b30]/10",
							kind === "hunk" && "bg-secondary/40 text-muted-foreground",
							kind === "meta" && "text-muted-foreground",
						)}
					>
						<span
							className={cn(
								"w-2 shrink-0 select-none",
								kind === "add" && "text-success-text",
								kind === "del" && "text-destructive-text",
							)}
						>
							{kind === "add" ? "+" : kind === "del" ? "−" : " "}
						</span>
						<span>{text}</span>
					</div>
				);
			})}
			{lines.length > MAX_DIFF_LINES ? (
				<div className="px-2.5 py-1 text-[11px] text-muted-foreground">
					… 还有 {lines.length - MAX_DIFF_LINES} 行
				</div>
			) : null}
		</div>
	);
}

/**
 * What a tool returned as pixels: a screenshot is evidence only if it can be
 * seen. Thumbnails keep the log one line tall until the row is opened; the
 * original opens in a new tab, where it can be inspected at full size.
 */
function ToolImages({ images }: { images: UiImage[] }) {
	const sessionId = useStore((state) => state.sessionId);
	return (
		<div className="mt-1.5 flex flex-wrap gap-2">
			{images.map((image, index) => {
				const source = imageSource(sessionId, image);
				return (
					<a
						// Positional by nature: one tool result's image list has no ids.
						key={index}
						href={source}
						target="_blank"
						rel="noreferrer"
						title="打开原图"
						className="block overflow-hidden rounded-[8px] border border-border bg-background transition-opacity hover:opacity-90"
					>
						<img
							src={source}
							alt={`工具输出图片 ${index + 1}`}
							loading="lazy"
							className="h-[92px] w-auto max-w-[220px] object-cover"
						/>
					</a>
				);
			})}
		</div>
	);
}

function Output({ text, error }: { text: string; error: boolean }) {
	const [copied, setCopied] = useState(false);

	const copy = async (): Promise<void> => {
		try {
			await navigator.clipboard.writeText(text);
			setCopied(true);
			setTimeout(() => setCopied(false), 1200);
		} catch {
			// Clipboard is unavailable outside secure contexts; the button just does nothing.
		}
	};

	return (
		<div className="group/output relative mt-1.5">
			<pre
				className={cn(
					"max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border px-2.5 py-2 font-mono text-[11.5px] leading-[19px]",
					error
						? "border-destructive/25 border-l-2 border-l-destructive bg-destructive/5 text-foreground/80"
						: "border-border bg-secondary/40 text-foreground/75",
				)}
			>
				{text}
			</pre>
			<button
				type="button"
				onClick={() => void copy()}
				aria-label="复制输出"
				className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-md bg-background/80 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover/output:opacity-100"
			>
				{copied ? <Check className="size-3" /> : <Copy className="size-3" />}
			</button>
		</div>
	);
}

export function ToolRun({ steps }: { steps: ToolStep[] }) {
	// One step does not need a group header: the row itself carries the state.
	if (steps.length === 1 && steps[0]) {
		return (
			<div className="py-1">
				<ToolRow step={steps[0]} />
			</div>
		);
	}
	return <RunGroup steps={steps} />;
}

function RunGroup({ steps }: { steps: ToolStep[] }) {
	const running = steps.some((step) => step.state === "running");
	const current = steps.find((step) => step.state === "running");
	// Folded by default, also while running: the header is the whole story until
	// the user asks for the log.
	const [open, setOpen] = useState(false);
	const files = touchedFiles(steps);
	const live = current ? `${verbOf(current.name)} ${current.target}` : "执行中";
	const summary =
		files > 0
			? `已执行 ${steps.length} 个操作，已修改 ${files} 个文件`
			: `已执行 ${steps.length} 个操作`;

	return (
		<div className="py-1">
			<button
				type="button"
				onClick={() => setOpen((value) => !value)}
				aria-expanded={open}
				className="flex h-7 max-w-full items-center gap-1.5 rounded-md pr-1 text-left text-[12px] leading-4 text-muted-foreground transition-colors duration-150 hover:text-foreground"
			>
				{running ? (
					<>
						<span className="size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-muted-foreground/25 border-t-foreground/70" />
						<span className="shrink-0">正在执行中</span>
						<span className="shrink-0 text-muted-foreground/40">·</span>
						<RollingLine text={live} />
					</>
				) : (
					<>
						<SquareTerminal className="size-3.5 shrink-0 text-muted-foreground/80" />
						<span className="shrink-0">{summary}</span>
						<ChevronRight
							className={cn(
								"size-3 shrink-0 text-muted-foreground/60 transition-transform duration-200 ease-standard",
								open && "rotate-90",
							)}
						/>
					</>
				)}
			</button>
			<div className="disclose" data-open={open}>
				<div>
					{/* Capped: an expanded log scrolls instead of pushing the answer down. */}
					<div className="mt-1 max-h-[132px] overflow-y-auto border-l border-border/70 pl-2">
						{steps.map((step) => (
							<ToolRow key={step.id} step={step} />
						))}
					</div>
				</div>
			</div>
		</div>
	);
}

/** Tools whose target is the file they write. */
const FILE_TOOLS = new Set(["write", "write_file", "edit", "multi_edit", "apply_patch"]);

/** How many distinct files this run changed: by tool target, else by the patch header. */
function touchedFiles(steps: ToolStep[]): number {
	const paths = new Set<string>();
	for (const step of steps) {
		if (FILE_TOOLS.has(step.name) && step.target.length > 0) paths.add(step.target);
		if (!step.patch) continue;
		for (const line of step.patch.split("\n")) {
			if (!line.startsWith("+++ ")) continue;
			const value = line
				.slice(4)
				.trim()
				.replace(/^[ab]\//, "");
			if (value.length > 0 && value !== "/dev/null") paths.add(value);
		}
	}
	return paths.size;
}

/**
 * The running step rolls like a ticker: the previous command slides up and out
 * while the next one rises into its place, so the header reads as a live feed
 * instead of a static summary.
 */
function RollingLine({ text }: { text: string }) {
	const [shown, setShown] = useState(text);
	const [leaving, setLeaving] = useState<string | null>(null);

	useEffect(() => {
		if (text === shown) return;
		setLeaving(shown);
		setShown(text);
		const timer = window.setTimeout(() => setLeaving(null), 220);
		return () => window.clearTimeout(timer);
	}, [shown, text]);

	return (
		<span className="relative block h-4 min-w-0 max-w-[340px] overflow-hidden">
			{leaving === null ? null : (
				<span className="absolute inset-x-0 top-0 animate-roll-out truncate">{leaving}</span>
			)}
			<span key={shown} className="block animate-roll-in truncate text-foreground/85">
				{shown}
			</span>
		</span>
	);
}

function ToolRow({ step }: { step: ToolStep }) {
	const failed = step.state === "error";
	const running = step.state === "running";
	const hasDetail =
		(step.output?.length ?? 0) > 0 || (step.patch?.length ?? 0) > 0 || (step.images?.length ?? 0) > 0;
	// Folded by default, also while running; the row opens on click.
	const [open, setOpen] = useState(false);
	const stats = step.patch ? patchStats(step.patch) : null;

	const row = (
		<>
			{/* Fixed status gutter: a successful step is blank, not a green dot. */}
			<span className="flex w-3 shrink-0 justify-center">
				{failed ? (
					<span className="size-1.5 rounded-full bg-destructive" />
				) : running ? (
					<span className="size-3 animate-spin rounded-full border-[1.5px] border-muted-foreground/25 border-t-foreground/70" />
				) : null}
			</span>
			<span
				className={cn(
					"shrink-0 text-[12px] leading-none",
					failed ? "text-destructive-text" : "text-muted-foreground",
				)}
			>
				{verbOf(step.name)}
			</span>
			<span
				className={cn(
					"min-w-0 flex-1 truncate font-mono text-[12px] leading-none",
					failed ? "text-destructive-text/90" : "text-foreground/80",
				)}
			>
				{step.target}
			</span>
			{stats && (stats.added > 0 || stats.removed > 0) ? (
				<span className="shrink-0 font-mono text-[10.5px] leading-none tabular-nums">
					{stats.added > 0 ? <span className="text-success-text">+{stats.added}</span> : null}
					{stats.removed > 0 ? <span className="ml-1.5 text-destructive-text">−{stats.removed}</span> : null}
				</span>
			) : null}
			{step.durationMs !== undefined ? (
				<span className="w-10 shrink-0 text-right font-mono text-[10.5px] leading-none tabular-nums text-muted-foreground">
					{formatDuration(step.durationMs)}
				</span>
			) : null}
			{hasDetail ? (
				<ChevronRight
					className={cn(
						"size-3 shrink-0 text-muted-foreground/45 transition-transform duration-200 ease-standard",
						open && "rotate-90",
					)}
				/>
			) : (
				<span className="w-3 shrink-0" />
			)}
		</>
	);

	const className = "flex h-7 w-full items-center gap-2 rounded-md px-1.5 text-left transition-colors";

	return (
		<div>
			{hasDetail ? (
				<button
					type="button"
					title={step.name}
					onClick={() => setOpen((value) => !value)}
					aria-expanded={open}
					className={cn(className, "hover:bg-selected-hover")}
				>
					{row}
				</button>
			) : (
				<div className={className} title={step.name}>
					{row}
				</div>
			)}
			<div className="disclose" data-open={open}>
				<div>
					<div className="pb-1 pl-5 pr-1">
						{step.images && step.images.length > 0 ? <ToolImages images={step.images} /> : null}
						{step.patch ? <Diff patch={step.patch} /> : null}
						{step.output ? <Output text={step.output} error={failed} /> : null}
					</div>
				</div>
			</div>
		</div>
	);
}
