// An assistant turn: one thinking entry at the top, prose as Markdown on the
// light field, and every consecutive tool call collapsed into a single run.
// Thinking never splits a run: it was the reason the same two headers repeated
// between every step.
import { AlertTriangle, Check, ChevronRight, Copy, GitBranch, ListTree, RefreshCw } from "lucide-react";
import { memo, useEffect, useState } from "react";
import type { UiBlock, UiMessage } from "../../contract/events.ts";
import { regenerate, sendPrompt } from "../api.ts";
import { useSessionActions } from "../lib/useSessionActions.ts";
import { useStore } from "../store.ts";
import { Markdown } from "./Markdown.tsx";
import { ToolRun, type ToolStep } from "./ToolRun.tsx";

type ToolStatusMap = Record<
	string,
	{ state: "running" | "ok" | "error"; durationMs?: number; patch?: string; output?: string }
>;
type ToolResultMap = Map<string, { text: string; isError: boolean; patch?: string }>;

type Segment = { kind: "prose"; text: string } | { kind: "tools"; steps: ToolStep[] };

const TARGET_KEYS = ["path", "file_path", "filePath", "command", "pattern", "query", "url"];

function oneLine(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

/**
 * Tool arguments arrive from the kernel as arbitrary JSON, so this is a trust
 * boundary: probe the well-known keys, then fall back to a compact JSON form.
 */
function describeArgs(args: unknown): string {
	if (typeof args === "string") return oneLine(args);
	if (args === null || typeof args !== "object") return "";
	const record = args as Record<string, unknown>;
	for (const key of TARGET_KEYS) {
		const value = record[key];
		if (typeof value === "string" && value.length > 0) return oneLine(value);
	}
	const serialized = JSON.stringify(args);
	return serialized === undefined || serialized === "{}" ? "" : oneLine(serialized);
}

function buildTurn(
	blocks: UiBlock[],
	results: ToolResultMap,
	tools: ToolStatusMap,
): { thinking: string[]; segments: Segment[] } {
	const thinking: string[] = [];
	const segments: Segment[] = [];

	for (const block of blocks) {
		if (block.type === "thinking") {
			// Collected into one entry above the turn instead of in place.
			thinking.push(block.text);
			continue;
		}
		if (block.type === "text") {
			const last = segments[segments.length - 1];
			// A run may carry several assistant messages; keep their prose apart.
			if (last?.kind === "prose")
				segments[segments.length - 1] = { kind: "prose", text: `${last.text}\n\n${block.text}` };
			else segments.push({ kind: "prose", text: block.text });
			continue;
		}
		if (block.type === "toolCall") {
			const status = tools[block.id];
			const result = results.get(block.id);
			const step: ToolStep = {
				id: block.id,
				name: block.name,
				target: describeArgs(block.args),
				state: status?.state ?? (result ? (result.isError ? "error" : "ok") : "running"),
				durationMs: status?.durationMs,
				output: result?.text || status?.output,
				// History carries the patch on the toolResult block; a live turn
				// carries it on the tool_end event.
				patch: result?.patch ?? status?.patch,
			};
			const last = segments[segments.length - 1];
			if (last?.kind === "tools") last.steps.push(step);
			else segments.push({ kind: "tools", steps: [step] });
		}
	}

	return { thinking, segments };
}

type AssistantTurnProps = {
	messages: UiMessage[];
	results: ToolResultMap;
	tools: ToolStatusMap;
	startedAt?: number;
	endedAt?: number;
	streaming?: boolean;
	canRegenerate?: boolean;
	onOpenBranch: () => void;
};

function AssistantTurnView({
	messages,
	results,
	tools,
	startedAt,
	endedAt,
	streaming = false,
	canRegenerate = false,
	onOpenBranch,
}: AssistantTurnProps) {
	const blocks = messages.flatMap((message) => message.blocks);
	const { thinking, segments } = buildTurn(blocks, results, tools);
	const error = messages.find((message) => message.error)?.error;
	const lastBlock = messages[messages.length - 1]?.blocks.at(-1);
	// Still producing reasoning: show one animated line instead of the finished entry.
	const thinkingLive = streaming && lastBlock?.type === "thinking";
	const elapsed = useElapsed(startedAt, endedAt, streaming);
	const prose = segments
		.filter((segment): segment is Extract<Segment, { kind: "prose" }> => segment.kind === "prose")
		.map((segment) => segment.text)
		.join("\n\n");
	const [copied, setCopied] = useState(false);
	const sessionId = useStore((state) => state.sessionId);
	const loadCurrent = useStore((state) => state.loadCurrent);
	const setError = useStore((state) => state.setError);
	const { fork } = useSessionActions();
	const lastAssistant = [...messages].reverse().find((message) => message.role === "assistant");
	const entryId = lastAssistant?.entryId;

	const regenerateTurn = async (): Promise<void> => {
		if (!entryId || streaming) return;
		try {
			const result = await regenerate(sessionId, entryId);
			loadCurrent(result.snapshot);
			await sendPrompt(sessionId, result.prompt);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	const copy = async (): Promise<void> => {
		try {
			await navigator.clipboard.writeText(prose);
			setCopied(true);
			setTimeout(() => setCopied(false), 1400);
		} catch {
			// Clipboard is unavailable outside secure contexts; the button just does nothing.
		}
	};

	return (
		<div className="group/turn relative mb-8">
			<div className="space-y-2.5">
				{thinking.length > 0 ? <Thinking parts={thinking} live={thinkingLive} /> : null}
				{segments.map((segment, index) =>
					segment.kind === "prose" ? (
						<Markdown key={index} text={segment.text} />
					) : (
						<ToolRun key={index} steps={segment.steps} />
					),
				)}
			</div>

			{streaming ? <StreamingDots /> : null}

			{error ? (
				<div className="mt-3 flex items-start gap-2 text-[12.5px] leading-5 text-destructive-text">
					<AlertTriangle className="mt-[3px] size-3.5 shrink-0" />
					<span className="break-words">{error}</span>
				</div>
			) : null}

			{elapsed !== null && elapsed > 0 ? (
				<div className="mt-2 text-[11px] leading-4 tabular-nums text-muted-foreground">
					用时 {formatElapsed(elapsed)}
				</div>
			) : null}

			{prose.length > 0 ? (
				<div className="absolute -bottom-6 right-0 flex items-center gap-0.5 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/turn:opacity-100">
					{canRegenerate ? (
						<button
							type="button"
							onClick={() => void regenerateTurn()}
							disabled={!entryId || streaming}
							aria-label="重新生成"
							title="重新生成"
							className="grid size-7 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-selected-hover hover:text-foreground disabled:opacity-40"
						>
							<RefreshCw className="size-3.5" />
						</button>
					) : null}
					<button
						type="button"
						onClick={onOpenBranch}
						aria-label="查看会话分支"
						title="查看会话分支"
						className="grid size-7 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-selected-hover hover:text-foreground"
					>
						<ListTree className="size-3.5" />
					</button>
					{entryId ? (
						<button
							type="button"
							onClick={() => void fork(sessionId, entryId, "at")}
							disabled={streaming}
							aria-label="从这里分叉"
							title="从这条回答之后分叉"
							className="grid size-7 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-selected-hover hover:text-foreground disabled:opacity-40"
						>
							<GitBranch className="size-3.5" />
						</button>
					) : null}
					<button
						type="button"
						onClick={() => void copy()}
						aria-label="复制回答"
						className="grid size-7 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-selected-hover hover:text-foreground"
					>
						{copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
					</button>
				</div>
			) : null}
		</div>
	);
}

function sameMessages(prev: UiMessage[], next: UiMessage[]): boolean {
	if (prev === next) return true;
	if (prev.length !== next.length) return false;
	for (let index = 0; index < prev.length; index += 1) {
		if (prev[index] !== next[index]) return false;
	}
	return true;
}

function toolCallIds(messages: UiMessage[]): string[] {
	const ids: string[] = [];
	for (const message of messages) {
		for (const block of message.blocks) {
			if (block.type === "toolCall") ids.push(block.id);
		}
	}
	return ids;
}

function sameResults(prev: ToolResultMap, next: ToolResultMap, ids: string[]): boolean {
	if (prev === next) return true;
	for (const id of ids) {
		const a = prev.get(id);
		const b = next.get(id);
		if (a === b) continue;
		if (!a || !b || a.text !== b.text || a.isError !== b.isError || a.patch !== b.patch) return false;
	}
	return true;
}

function sameTools(prev: ToolStatusMap, next: ToolStatusMap, ids: string[]): boolean {
	if (prev === next) return true;
	for (const id of ids) {
		const a = prev[id];
		const b = next[id];
		if (a === b) continue;
		if (
			!a ||
			!b ||
			a.state !== b.state ||
			a.durationMs !== b.durationMs ||
			a.patch !== b.patch ||
			a.output !== b.output
		)
			return false;
	}
	return true;
}

/**
 * Every delta replaces the messages array, but only the streaming turn's message
 * changes. Re-rendering completed turns re-parsed all their Markdown, dropped
 * frames, and made several deltas land in one paint. Compare references (and the
 * few tool fields that can change after the turn) so finished turns stay still.
 */
function sameTurn(prev: AssistantTurnProps, next: AssistantTurnProps): boolean {
	if (prev.streaming !== next.streaming || prev.canRegenerate !== next.canRegenerate) return false;
	if (prev.startedAt !== next.startedAt || prev.endedAt !== next.endedAt) return false;
	if (!sameMessages(prev.messages, next.messages)) return false;
	const ids = toolCallIds(prev.messages);
	return sameResults(prev.results, next.results, ids) && sameTools(prev.tools, next.tools, ids);
}

export const AssistantTurn = memo(AssistantTurnView, sameTurn);

function Thinking({ parts, live }: { parts: string[]; live: boolean }) {
	if (live) {
		return (
			<div className="flex h-5 items-center gap-1.5 text-[12px] leading-5 text-muted-foreground">
				<span>思考中</span>
				<span className="flex items-center gap-[3px]">
					<span className="size-[3px] animate-pulse rounded-full bg-muted-foreground/70" />
					<span className="size-[3px] animate-pulse rounded-full bg-muted-foreground/70 [animation-delay:160ms]" />
					<span className="size-[3px] animate-pulse rounded-full bg-muted-foreground/70 [animation-delay:320ms]" />
				</span>
			</div>
		);
	}

	return (
		<details className="group/think">
			<summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-[12px] leading-5 text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
				<ChevronRight className="size-3 transition-transform group-open/think:rotate-90" />
				思考{parts.length > 1 ? ` · ${parts.length} 段` : ""}
			</summary>
			<div className="mt-1.5 max-h-60 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-[13px] leading-[21px] text-muted-foreground">
				{parts.join("\n\n")}
			</div>
		</details>
	);
}

function useElapsed(
	startedAt: number | undefined,
	endedAt: number | undefined,
	running: boolean,
): number | null {
	const [now, setNow] = useState(() => Date.now());

	useEffect(() => {
		if (!running || startedAt === undefined) return;
		const timer = window.setInterval(() => setNow(Date.now()), 250);
		return () => window.clearInterval(timer);
	}, [running, startedAt]);

	if (startedAt === undefined) return null;
	const end = running ? now : (endedAt ?? now);
	return Math.max(0, end - startedAt);
}

function formatElapsed(ms: number): string {
	if (ms < 1000) return `${Math.round(ms)}ms`;
	const seconds = ms / 1000;
	if (seconds < 60) return `${seconds.toFixed(1)}s`;
	const minutes = Math.floor(seconds / 60);
	return `${minutes}m ${Math.round(seconds % 60)}s`;
}

function StreamingDots() {
	return (
		<div className="flex gap-1 py-1">
			<span className="size-[5px] animate-pulse rounded-full bg-muted-foreground/40" />
			<span className="size-[5px] animate-pulse rounded-full bg-muted-foreground/40 [animation-delay:160ms]" />
			<span className="size-[5px] animate-pulse rounded-full bg-muted-foreground/40 [animation-delay:320ms]" />
		</div>
	);
}
