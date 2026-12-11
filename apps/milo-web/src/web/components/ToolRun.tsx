// A run of tool calls rendered as a log, not as cards: one 28px row per step
// behind a shared rule. A successful step carries no status mark at all; only a
// running or failed step earns one. Rows speak in verbs (读取/运行/修改) so the
// same line covers file edits, shell commands, MCP calls and tools added later.
import { Check, ChevronRight, Copy } from "lucide-react";
import { useState } from "react";
import { cn } from "../lib/utils.ts";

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
	find: "查找",
	ls: "列出",
	list: "列出",
	list_dir: "列出",
	web_search: "搜索网页",
	web_fetch: "抓取",
	fetch: "抓取",
	task: "委派",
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
	// Folded by default: the header carries the live state, the body is on demand.
	const [open, setOpen] = useState(false);

	const total = steps.reduce((sum, step) => sum + (step.durationMs ?? 0), 0);

	return (
		<div className="py-1">
			<button
				type="button"
				onClick={() => setOpen((value) => !value)}
				aria-expanded={open}
				className="flex h-7 max-w-full items-center gap-1.5 text-[12px] leading-4 text-muted-foreground transition-colors hover:text-foreground"
			>
				<ChevronRight className={cn("size-3 shrink-0 transition-transform", open && "rotate-90")} />
				<span className="shrink-0">执行记录</span>
				<span className="shrink-0 text-muted-foreground/50">·</span>
				<span className="shrink-0">{steps.length} 步</span>
				{running ? (
					<>
						<span className="ml-0.5 flex shrink-0 items-center gap-[3px]">
							<span className="size-[3px] animate-pulse rounded-full bg-primary" />
							<span className="size-[3px] animate-pulse rounded-full bg-primary [animation-delay:160ms]" />
							<span className="size-[3px] animate-pulse rounded-full bg-primary [animation-delay:320ms]" />
						</span>
						<span className="min-w-0 max-w-[240px] truncate text-running-text">
							{current ? `${verbOf(current.name)} ${current.target}` : "执行中"}
						</span>
					</>
				) : total > 0 ? (
					<>
						<span className="shrink-0 text-muted-foreground/50">·</span>
						<span className="shrink-0 tabular-nums">{formatDuration(total)}</span>
					</>
				) : null}
			</button>
			{open ? (
				<div className="mt-1 border-l border-border/70 pl-2.5">
					{steps.map((step) => (
						<ToolRow key={step.id} step={step} />
					))}
				</div>
			) : null}
		</div>
	);
}

function ToolRow({ step }: { step: ToolStep }) {
	// Every detail is on demand: a failed step is marked on the row, not opened for you.
	const [open, setOpen] = useState(false);
	const hasDetail = (step.output?.length ?? 0) > 0 || (step.patch?.length ?? 0) > 0;
	const failed = step.state === "error";
	const running = step.state === "running";
	const stats = step.patch ? patchStats(step.patch) : null;

	const row = (
		<>
			{/* Fixed status gutter: a successful step is blank, not a green dot. */}
			<span className="flex w-1.5 shrink-0 justify-center">
				{failed ? (
					<span className="size-1.5 rounded-full bg-destructive" />
				) : running ? (
					<span className="size-1.5 animate-pulse rounded-full bg-primary" />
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
			{open ? (
				<div className="pb-1 pl-3.5">
					{step.patch ? <Diff patch={step.patch} /> : null}
					{step.output ? <Output text={step.output} error={failed} /> : null}
				</div>
			) : null}
		</div>
	);
}
