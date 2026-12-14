// Run history for one automation: what happened, what it cost, and the way back
// into the session that produced it. Rows stay one line until clicked, because
// the conclusion matters only when the user asks for it.
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { useState } from "react";
import type { Automation, AutomationRun } from "../../contract/automations.ts";
import { describeNext } from "../lib/plan.ts";
import { cn } from "../lib/utils.ts";

const STATUS_STYLE: Record<AutomationRun["status"], { dot: string; label: string }> = {
	running: { dot: "bg-sky-500", label: "运行中" },
	ok: { dot: "bg-emerald-500", label: "完成" },
	attention: { dot: "bg-amber-500", label: "需关注" },
	failed: { dot: "bg-red-500", label: "失败" },
	aborted: { dot: "bg-red-400", label: "已停止" },
	skipped: { dot: "bg-muted-foreground/40", label: "跳过" },
	queued: { dot: "bg-sky-400", label: "排队中" },
};

function clock(at: number): string {
	return new Date(at).toLocaleString("zh-CN", {
		month: "numeric",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

function duration(run: AutomationRun): string {
	if (run.finishedAt === undefined) return "";
	const seconds = Math.max(0, Math.round((run.finishedAt - run.startedAt) / 1000));
	if (seconds < 60) return `${seconds} 秒`;
	const minutes = Math.round(seconds / 60);
	return minutes < 60 ? `${minutes} 分钟` : `${Math.round(minutes / 60)} 小时`;
}

/**
 * The row's single line. A conclusion when the run reached one, otherwise why it
 * did not: "已停止" alone says less than "这次运行被停止".
 */
function headline(run: AutomationRun): string {
	if (run.status === "ok" || run.status === "attention") {
		return run.report?.title ?? STATUS_STYLE[run.status].label;
	}
	return run.detail ?? run.report?.title ?? STATUS_STYLE[run.status].label;
}

function planZone(automation: Automation): string {
	return automation.schedule.kind === "cron"
		? automation.schedule.timeZone
		: Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function RunRow({ run, onOpenSession }: { run: AutomationRun; onOpenSession: (sessionId: string) => void }) {
	const [open, setOpen] = useState(false);
	const style = STATUS_STYLE[run.status];
	const summary = run.report?.summary;

	return (
		<li className="rounded-[9px] transition-colors hover:bg-selected-hover">
			<div className="flex items-center gap-1 pr-1">
				<button
					type="button"
					onClick={() => setOpen((value) => !value)}
					aria-expanded={open}
					className="flex min-w-0 flex-1 items-center gap-2 rounded-[9px] px-2 py-1.5 text-left"
				>
					<span className={cn("size-1.5 shrink-0 rounded-full", style.dot)} />
					<span className="shrink-0 text-[11px] leading-4 tabular-nums text-muted-foreground/55">
						{clock(run.startedAt)}
					</span>
					<span className="min-w-0 flex-1 truncate text-[12.5px] leading-5">{headline(run)}</span>
					{run.cost === undefined ? null : (
						<span className="shrink-0 text-[10.5px] leading-4 tabular-nums text-muted-foreground/40">
							${run.cost.toFixed(3)}
						</span>
					)}
					<span className="w-[42px] shrink-0 text-right text-[10.5px] leading-4 text-muted-foreground/40">
						{duration(run)}
					</span>
					<ChevronDown
						className={cn(
							"size-3 shrink-0 text-muted-foreground/35 transition-transform duration-200",
							open && "rotate-180",
						)}
					/>
				</button>
				{run.sessionId ? (
					<button
						type="button"
						aria-label="打开这次运行的会话"
						title="打开会话"
						onClick={() => {
							const sessionId = run.sessionId;
							if (sessionId) onOpenSession(sessionId);
						}}
						className="grid size-6 shrink-0 place-items-center rounded-[6px] text-muted-foreground/50 transition-colors hover:bg-secondary hover:text-foreground"
					>
						<ArrowUpRight className="size-3.5" />
					</button>
				) : (
					<span className="size-6 shrink-0" />
				)}
			</div>

			{open ? (
				<div className="px-2 pb-2 pl-[18px]">
					<div className="flex items-center gap-1.5 pb-1">
						<span className="text-[11px] font-medium text-foreground/70">{style.label}</span>
						{run.reason ? <span className="text-[11px] text-muted-foreground/50">{run.reason}</span> : null}
					</div>
					{summary ? <p className="text-[12px] leading-5 text-muted-foreground/80">{summary}</p> : null}
					{run.report?.items && run.report.items.length > 0 ? (
						<ul className="mt-1.5 flex flex-col gap-1">
							{run.report.items.map((item) => (
								<li key={item} className="flex gap-1.5 text-[12px] leading-5 text-foreground/75">
									<span className="text-muted-foreground/40">·</span>
									<span className="min-w-0 flex-1">{item}</span>
								</li>
							))}
						</ul>
					) : null}
					{run.report?.nextRunHint ? (
						<p className="mt-1.5 text-[11.5px] leading-5 text-muted-foreground/60">
							下次建议：{run.report.nextRunHint}
						</p>
					) : null}
				</div>
			) : null}
		</li>
	);
}

export function AutomationRuns({
	automation,
	runs,
	onOpenSession,
}: {
	automation: Automation;
	runs: AutomationRun[];
	onOpenSession: (sessionId: string) => void;
}) {
	return (
		<section className="mt-7 border-t border-border/60 pt-4">
			<div className="mb-2 flex items-baseline justify-between">
				<h3 className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted-foreground/70">
					运行记录
				</h3>
				<span className="text-[11px] text-muted-foreground/45">
					{automation.nextRunAt === null
						? "没有下一次运行"
						: `下次 ${describeNext(automation.nextRunAt, planZone(automation))}`}
				</span>
			</div>

			{runs.length === 0 ? (
				<p className="rounded-[10px] bg-secondary/25 px-3 py-4 text-center text-[12px] text-muted-foreground/60">
					还没有运行过。点「运行一次」可以先看结果。
				</p>
			) : (
				<ul className="flex flex-col gap-0.5">
					{runs.map((run) => (
						<RunRow key={run.id} run={run} onOpenSession={onOpenSession} />
					))}
				</ul>
			)}
		</section>
	);
}
