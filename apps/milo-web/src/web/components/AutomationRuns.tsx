// Run history for one automation: status, cost, the structured conclusion, and a
// way back into the session that produced it.
import { ArrowUpRight } from "lucide-react";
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
	return `${Math.round(seconds / 60)} 分钟`;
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
				<h3 className="text-[12px] font-medium uppercase tracking-[0.08em] text-muted-foreground/70">
					运行记录
				</h3>
				<span className="text-[11px] text-muted-foreground/50">
					{automation.nextRunAt === null
						? "没有下一次运行"
						: `下次 ${describeNext(automation.nextRunAt, planZone(automation))}`}
				</span>
			</div>
			{runs.length === 0 ? (
				<p className="rounded-[10px] bg-secondary/25 px-3 py-4 text-center text-[12px] text-muted-foreground/70">
					还没有运行过。点「运行一次」可以先看结果。
				</p>
			) : (
				<ul className="space-y-1">
					{runs.map((run) => {
						const style = STATUS_STYLE[run.status];
						return (
							<li key={run.id} className="rounded-[10px] px-2 py-2 transition-colors hover:bg-secondary/30">
								<div className="flex items-center gap-2">
									<span className={cn("size-1.5 shrink-0 rounded-full", style.dot)} />
									<span className="text-[12px] tabular-nums text-muted-foreground/70">
										{clock(run.startedAt)}
									</span>
									<span className="text-[12px] font-medium">{style.label}</span>
									{run.cost !== undefined ? (
										<span className="text-[11px] tabular-nums text-muted-foreground/50">
											${run.cost.toFixed(3)}
										</span>
									) : null}
									<span className="text-[11px] text-muted-foreground/40">{duration(run)}</span>
									<div className="flex-1" />
									{run.sessionId ? (
										<button
											type="button"
											onClick={() => {
												if (run.sessionId) onOpenSession(run.sessionId);
											}}
											className="inline-flex items-center gap-0.5 rounded-[6px] px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
										>
											打开会话
											<ArrowUpRight className="size-3" />
										</button>
									) : null}
								</div>
								<div className="mt-0.5 pl-3.5">
									<span className="text-[12.5px] leading-5">{run.report?.title ?? run.detail ?? ""}</span>
									{run.report?.summary ? (
										<p className="mt-0.5 line-clamp-2 text-[11.5px] leading-5 text-muted-foreground/80">
											{run.report.summary}
										</p>
									) : null}
									{run.report?.items && run.report.items.length > 0 ? (
										<ul className="mt-1 space-y-0.5">
											{run.report.items.map((item) => (
												<li
													key={item}
													className="text-[11.5px] leading-5 text-muted-foreground/70 before:mr-1.5 before:content-['·']"
												>
													{item}
												</li>
											))}
										</ul>
									) : null}
								</div>
							</li>
						);
					})}
				</ul>
			)}
		</section>
	);
}

function planZone(automation: Automation): string {
	return automation.schedule.kind === "cron"
		? automation.schedule.timeZone
		: Intl.DateTimeFormat().resolvedOptions().timeZone;
}
