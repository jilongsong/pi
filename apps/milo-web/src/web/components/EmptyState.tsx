// The empty state is an entry point, not a decoration: a greeting, the project's
// own facts, and up to four next steps derived from what is actually on disk
// (`GET /sessions/:id/suggestions`). The rows keep their height while that probe
// loads, so the composer never jumps under the cursor.
import { BookOpen, FlaskConical, FolderTree, GitBranch, Package, Search, Sparkles, Terminal } from "lucide-react";
import { useEffect, useState } from "react";
import type { Suggestion, SuggestionIcon, SuggestionsResponse } from "../../contract/suggestions.ts";
import { fetchSuggestions } from "../api.ts";
import { baseName } from "../lib/session.ts";
import { useStore } from "../store.ts";
import { Bot } from "./Bot.tsx";

const ICONS: Record<SuggestionIcon, typeof FolderTree> = {
	folder: FolderTree,
	git: GitBranch,
	terminal: Terminal,
	book: BookOpen,
	test: FlaskConical,
	package: Package,
	search: Search,
};

/** Same shape as a probe result, so a failed request costs no layout either. */
const FALLBACK: Suggestion[] = [
	{
		id: "structure",
		icon: "folder",
		label: "看看当前目录的结构",
		prompt: "看看当前目录的结构，先告诉我这是什么项目。",
	},
	{
		id: "changes",
		icon: "git",
		label: "检查未提交的改动",
		prompt: "检查有没有未提交的改动，并说明改了什么。",
	},
	{
		id: "typecheck",
		icon: "terminal",
		label: "跑一遍类型检查",
		prompt: "跑一遍 typecheck，失败的话帮我修。",
	},
];

type Probe =
	| { state: "loading" }
	| { state: "ready"; response: SuggestionsResponse }
	| { state: "fallback" };

/**
 * The probe answers per directory, but the page only renders it for an empty
 * session, so keying it on the session is enough: a new session is a new probe.
 */
function useSuggestions(sessionId: string): Probe {
	const [probe, setProbe] = useState<Probe>({ state: "loading" });
	useEffect(() => {
		if (!sessionId) return;
		let live = true;
		setProbe({ state: "loading" });
		fetchSuggestions(sessionId)
			.then((response) => {
				if (live) setProbe({ state: "ready", response });
			})
			.catch(() => {
				// A suggestion is a hint, not a dependency: silence keeps the page usable
				// when the probe route is the one thing that is down.
				if (live) setProbe({ state: "fallback" });
			});
		return () => {
			live = false;
		};
	}, [sessionId]);
	return probe;
}

function greeting(): string {
	const hour = new Date().getHours();
	if (hour < 6) return "凌晨好";
	if (hour < 12) return "早上好";
	if (hour < 14) return "中午好";
	if (hour < 18) return "下午好";
	return "晚上好";
}

function SuggestionRow({ suggestion, onPick }: { suggestion: Suggestion; onPick: (prompt: string) => void }) {
	const Icon = ICONS[suggestion.icon];
	return (
		<button
			type="button"
			title={suggestion.prompt}
			onClick={() => onPick(suggestion.prompt)}
			className="group flex h-11 w-full items-center gap-3 rounded-[10px] px-3 text-left transition-colors duration-150 hover:bg-secondary/70"
		>
			<Icon className="size-4 shrink-0 text-muted-foreground/80 transition-colors group-hover:text-primary" />
			<span className="min-w-0 flex-1 truncate text-[13.5px] leading-5">{suggestion.label}</span>
			<span className="shrink-0 text-[11px] text-transparent transition-colors duration-150 group-hover:text-muted-foreground/70">
				填入 ↵
			</span>
		</button>
	);
}

/** Rows and chips held at their final size, so nothing shifts under the cursor. */
function Skeleton() {
	return (
		<div aria-hidden="true" className="animate-pulse">
			<div className="mb-2 flex gap-1.5">
				<span className="h-[18px] w-12 rounded-full bg-secondary/80" />
				<span className="h-[18px] w-14 rounded-full bg-secondary/60" />
				<span className="h-[18px] w-10 rounded-full bg-secondary/50" />
			</div>
			{[0, 1, 2].map((row) => (
				<div key={row} className="flex h-11 items-center gap-3 px-3">
					<span className="size-4 rounded bg-secondary/70" />
					<span
						className="h-3 rounded bg-secondary/60"
						style={{ width: `${62 - row * 9}%` }}
					/>
				</div>
			))}
		</div>
	);
}

export function EmptyState() {
	const cwd = useStore((state) => state.cwd);
	const sessionId = useStore((state) => state.sessionId);
	const setDraft = useStore((state) => state.setDraft);
	const probe = useSuggestions(sessionId);

	const suggestions = probe.state === "ready" ? probe.response.suggestions : FALLBACK;
	const badges = probe.state === "ready" ? probe.response.badges : [];
	const loading = probe.state === "loading";

	const prefill = (prompt: string): void => {
		setDraft(prompt);
		requestAnimationFrame(() => document.getElementById("composer-input")?.focus());
	};

	return (
		<div className="animate-rise flex flex-col pb-3">
			<div className="mx-auto w-full max-w-[1040px] px-6">
				<div className="mb-8 flex items-center gap-5">
					<Bot variant="headphones" className="size-[76px] shrink-0 text-foreground" />
					<div className="min-w-0">
						<h2 className="text-[30px] font-semibold leading-9 tracking-[-0.024em]">{greeting()}</h2>
						<p className="mt-1.5 text-[15px] leading-6 text-muted-foreground">
							我在 {baseName(cwd) || "当前目录"} 里待命。说一句要做什么就行。
						</p>
					</div>
				</div>

				{loading ? (
					<Skeleton />
				) : (
					<>
						{badges.length > 0 ? (
							<div className="mb-2 flex flex-wrap gap-1.5">
								{badges.map((badge) => (
									<span
										key={badge}
										className="rounded-full bg-secondary/70 px-2 py-[1px] text-[11px] leading-4 text-muted-foreground"
									>
										{badge}
									</span>
								))}
							</div>
						) : null}
						<div>
							{suggestions.map((suggestion) => (
								<SuggestionRow key={suggestion.id} suggestion={suggestion} onPick={prefill} />
							))}
						</div>
						<p className="mt-2 flex items-center gap-1.5 px-3 text-[11.5px] leading-5 text-muted-foreground/60">
							<Sparkles className="size-3 shrink-0" />
							这些是根据这个目录里的文件挑的，直接说别的也行。
						</p>
					</>
				)}
			</div>
		</div>
	);
}
