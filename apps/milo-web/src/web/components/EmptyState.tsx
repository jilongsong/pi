// The empty state is an entry point, not a decoration: a greeting, one line of
// context, and three things to run. Clicking one writes the composer draft.
import { FolderTree, GitBranch, Terminal } from "lucide-react";
import { baseName } from "../lib/session.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { Bot } from "./Bot.tsx";

const SUGGESTIONS = [
	{
		icon: FolderTree,
		label: "看看当前目录的结构",
		prompt: "看看当前目录的结构，先告诉我这是什么项目。",
	},
	{
		icon: GitBranch,
		label: "检查未提交的改动",
		prompt: "检查有没有未提交的改动，并说明改了什么。",
	},
	{
		icon: Terminal,
		label: "跑一遍类型检查",
		prompt: "跑一遍 typecheck，失败的话帮我修。",
	},
];

function greeting(): string {
	const hour = new Date().getHours();
	if (hour < 6) return "凌晨好";
	if (hour < 12) return "早上好";
	if (hour < 14) return "中午好";
	if (hour < 18) return "下午好";
	return "晚上好";
}

export function EmptyState() {
	const cwd = useStore((state) => state.cwd);
	const setDraft = useStore((state) => state.setDraft);

	const prefill = (prompt: string): void => {
		setDraft(prompt);
		requestAnimationFrame(() => document.getElementById("composer-input")?.focus());
	};

	return (
		<div className="animate-rise flex flex-col pb-3">
			<div className="mx-auto w-full max-w-[1200px] px-6">
				<div className="mb-8 flex items-center gap-5">
					<Bot variant="headphones" className="size-[76px] shrink-0 text-foreground" />
					<div className="min-w-0">
						<h2 className="text-[30px] font-semibold leading-9 tracking-[-0.024em]">{greeting()}</h2>
						<p className="mt-1.5 text-[15px] leading-6 text-muted-foreground">
							我在 {baseName(cwd) || "当前目录"} 里待命。说一句要做什么就行。
						</p>
					</div>
				</div>
				<div>
					{SUGGESTIONS.map((suggestion) => (
						<button
							key={suggestion.prompt}
							type="button"
							onClick={() => prefill(suggestion.prompt)}
							className={cn(
								"group flex h-11 w-full items-center gap-3 rounded-[10px] px-3 text-left",
								"transition-colors duration-150 hover:bg-secondary/70",
							)}
						>
							<suggestion.icon className="size-4 shrink-0 text-muted-foreground/80 transition-colors group-hover:text-primary" />
							<span className="flex-1 text-[13.5px] leading-5">{suggestion.label}</span>
							<span className="text-[11px] text-muted-foreground/0 transition-colors duration-150 group-hover:text-muted-foreground/70">
								↵
							</span>
						</button>
					))}
				</div>
			</div>
		</div>
	);
}
