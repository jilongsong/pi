// The skills tab: what the open session loaded, where each skill came from, and
// what the loader complained about.
//
// Read-only on purpose. A skill is a file the kernel discovers at session start;
// the page shows the model's actual view of them (name, description, scope) and
// offers one action — reload the idle sessions after editing a file.
import { ChevronDown, RefreshCw, ShieldAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { SkillDiagnostic, SkillInfo, SkillScope, SkillsResponse } from "../../contract/skills.ts";
import { fetchSkills, reloadSessions } from "../api.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { Button } from "../ui/components/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/components/popover.tsx";

const SCOPE_LABELS: Record<SkillScope, string> = {
	user: "用户",
	project: "项目",
	package: "包",
	path: "路径",
};

export function SkillsView({ active }: { active: boolean }) {
	const [data, setData] = useState<SkillsResponse | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [reloading, setReloading] = useState(false);
	const sessionId = useStore((state) => state.sessionId);
	const version = useRef(0);
	const mounted = useRef(true);

	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);

	const refresh = async (): Promise<void> => {
		const token = ++version.current;
		try {
			const next = await fetchSkills();
			if (version.current !== token || !mounted.current) return;
			setData(next);
			setError(null);
		} catch (cause) {
			if (version.current !== token || !mounted.current) return;
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	// Skills belong to a session, so a new session means a new list.
	useEffect(() => {
		if (active) void refresh();
	}, [active, sessionId]);

	const reload = async (): Promise<void> => {
		setReloading(true);
		setError(null);
		try {
			const result = await reloadSessions();
			if (!mounted.current) return;
			if (result.busy.length > 0) {
				setError(`${result.busy.length} 个会话正在运行，下一次运行前不会重新读取。`);
			}
			await refresh();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			if (mounted.current) setReloading(false);
		}
	};

	const skills = data?.skills ?? [];
	const diagnostics = data?.diagnostics ?? [];

	return (
		<div className="space-y-5">
			<div className="flex justify-end">
				<Button type="button" size="sm" variant="outline" onClick={() => void reload()} disabled={reloading}>
					<RefreshCw className={cn(reloading && "animate-spin")} />
					重新读取
				</Button>
			</div>

			{data?.sessionId === null ? (
				<p className="rounded-[12px] border border-dashed border-border/70 px-3 py-9 text-center text-[12px] leading-5 text-muted-foreground/55">
					打开一个会话后读取它加载的技能。
				</p>
			) : null}

			{skills.length === 0 && data?.sessionId ? (
				<p className="rounded-[12px] border border-dashed border-border/70 px-3 py-9 text-center text-[12px] leading-5 text-muted-foreground/55">
					这个会话没有加载任何技能。
				</p>
			) : null}

			{skills.length > 0 ? (
				<div className="overflow-hidden rounded-[12px] border border-border/70">
					{skills.map((skill, index) => (
						<div key={skill.filePath} className={cn(index > 0 && "border-t border-border/60")}>
							<SkillRow skill={skill} />
						</div>
					))}
				</div>
			) : null}

			{diagnostics.length > 0 ? <Diagnostics diagnostics={diagnostics} /> : null}

			{error ? <p className="text-[11.5px] leading-5 text-destructive-text">{error}</p> : null}
		</div>
	);
}

/** One skill: name, where it came from, its description, and how to call it. */
function SkillRow({ skill }: { skill: SkillInfo }) {
	return (
		<Popover>
			<PopoverTrigger asChild>
				<button
					type="button"
					className="group/row flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-secondary/25 data-[state=open]:bg-secondary/25"
				>
					<div className="min-w-0 flex-1">
						<div className="flex items-center gap-2">
							<span className="truncate text-[13px] font-medium tracking-[-0.01em]">{skill.name}</span>
							<span className="shrink-0 text-[10.5px] leading-4 text-muted-foreground/55">
								{[SCOPE_LABELS[skill.scope], skill.modelVisible ? null : "仅命令"]
									.filter((part) => part !== null)
									.join(" · ")}
							</span>
						</div>
						{/* A button holds phrasing content only, so the description is a block span. */}
						<span className="mt-px block line-clamp-2 text-[11px] leading-4 text-muted-foreground/60">
							{skill.description}
						</span>
					</div>
					<ChevronDown className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/40 transition-transform group-data-[state=open]/row:rotate-180" />
				</button>
			</PopoverTrigger>
			<PopoverContent align="end" sideOffset={6} className="w-[min(440px,calc(100vw-48px))] space-y-3 p-3.5">
				<div className="space-y-1">
					<div className="text-[12.5px] font-medium">{skill.name}</div>
					<p className="text-[11px] leading-[17px] text-muted-foreground/70">{skill.description}</p>
				</div>
				<div className="space-y-1.5 text-[10.5px] leading-4 text-muted-foreground/60">
					<div className="flex gap-2">
						<span className="w-12 shrink-0 text-muted-foreground/45">命令</span>
						<span className="font-mono text-[10.5px] text-foreground/75">{`/skill:${skill.name}`}</span>
					</div>
					<div className="flex gap-2">
						<span className="w-12 shrink-0 text-muted-foreground/45">来源</span>
						<span>{SCOPE_LABELS[skill.scope]}</span>
					</div>
					<div className="flex gap-2">
						<span className="w-12 shrink-0 text-muted-foreground/45">文件</span>
						<span className="break-all font-mono text-[10.5px]">{skill.filePath}</span>
					</div>
				</div>
			</PopoverContent>
		</Popover>
	);
}

/** Loader warnings and name collisions: the reason a skill you wrote is missing. */
function Diagnostics({ diagnostics }: { diagnostics: SkillDiagnostic[] }) {
	return (
		<div className="flex items-start gap-2 rounded-[12px] bg-amber-500/10 px-3 py-2">
			<ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-amber-700 dark:text-amber-300" />
			<div className="min-w-0 space-y-1 text-[11.5px] leading-5 text-amber-700 dark:text-amber-300">
				{diagnostics.map((diagnostic, index) => (
					<div key={`${diagnostic.message}-${index}`}>
						<span>{diagnostic.message}</span>
						{diagnostic.path ? (
							<span className="block break-all font-mono text-[10.5px] opacity-70">{diagnostic.path}</span>
						) : null}
					</div>
				))}
			</div>
		</div>
	);
}
