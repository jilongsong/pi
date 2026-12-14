// The execution contract as a status pill pinned to the conversation's top-right.
//
// A pill, not a row: it carries identity (icon), the plan title, and progress, and
// nothing else. Everything a person checks — steps, expected output, criteria,
// evidence — is one click away in a popover, so the reading column keeps its width
// and the pill never sits between a message and the composer.
//
// It floats over the conversation, which reserves a band for it while a task
// exists (`Thread` adds the top padding). Nothing here decides anything: the
// server's task gate does.

import { Check, ChevronDown, ListChecks, Minus, TriangleAlert } from "lucide-react";
import type { UiTask, UiTaskStep } from "../../contract/events.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/components/popover.tsx";

const RADIUS = 6.4;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function StepMark({ status }: { status: UiTaskStep["status"] }) {
	if (status === "done") return <Check className="size-3 shrink-0 text-success-text" strokeWidth={2.5} />;
	if (status === "skipped") return <Minus className="size-3 shrink-0 text-muted-foreground/70" strokeWidth={2.5} />;
	if (status === "active") {
		return <span className="size-[7px] shrink-0 rounded-full bg-primary ring-[3px] ring-primary/15" />;
	}
	return <span className="size-[7px] shrink-0 rounded-full border border-muted-foreground/30" />;
}

function Progress({ percent, muted }: { percent: number; muted?: boolean }) {
	const offset = CIRCUMFERENCE * (1 - Math.max(0, Math.min(100, percent)) / 100);
	return (
		<svg width="16" height="16" viewBox="0 0 16 16" className="shrink-0" aria-hidden>
			<circle cx="8" cy="8" r={RADIUS} fill="none" strokeWidth="1.9" className="stroke-muted-foreground/25" />
			<circle
				cx="8"
				cy="8"
				r={RADIUS}
				fill="none"
				strokeWidth="1.9"
				strokeLinecap="round"
				strokeDasharray={CIRCUMFERENCE}
				strokeDashoffset={offset}
				transform="rotate(-90 8 8)"
				className={muted ? "stroke-muted-foreground/50" : percent >= 100 ? "stroke-success-text" : "stroke-primary"}
			/>
		</svg>
	);
}

/** Counts a person checks: accepted criteria and recorded evidence. */
function tally(task: UiTask): string {
	const accepted = task.criteria.filter((criterion) => criterion.status === "satisfied").length;
	const parts: string[] = [];
	if (task.criteria.length > 0) parts.push(`验收 ${accepted}/${task.criteria.length}`);
	if (task.evidence.length > 0) parts.push(`证据 ${task.evidence.length}`);
	return parts.join(" · ");
}

export function TaskPill() {
	const task = useStore((state) => state.task);
	if (!task) return null;

	const active = task.steps.find((step) => step.status === "active");
	const done = task.status === "done";
	const cancelled = task.status === "cancelled";
	const blocked = !done && !cancelled && (task.status === "blocked" || task.blockers.length > 0);
	const line = done
		? task.completionSummary ?? "已完成"
		: cancelled
			? "已取消"
			: (blocked ? task.blockers[0]?.reason : undefined) ?? active?.text ?? task.currentStep;
	const summary = tally(task);

	return (
		<Popover>
			<PopoverTrigger
				aria-label={`任务：${task.title}`}
				title={task.objective}
				className={cn(
					"flex h-[30px] max-w-full items-center gap-1.5 rounded-full border border-border bg-surface pl-1.5 pr-2.5",
					"shadow-[0_1px_2px_rgb(0_0_0_/_0.06),0_6px_16px_-12px_rgb(0_0_0_/_0.3)]",
					"transition-colors hover:bg-secondary/50",
				)}
			>
				<span
					className={cn(
						"grid size-5 shrink-0 place-items-center rounded-full",
						done
							? "bg-success-text/12 text-success-text"
							: cancelled
								? "bg-secondary text-muted-foreground"
								: blocked
									? "bg-warning-text/12 text-warning-text"
									: "bg-primary/10 text-primary",
					)}
				>
					{done ? (
						<Check className="size-3" strokeWidth={3} />
					) : cancelled ? (
						<Minus className="size-3" strokeWidth={3} />
					) : blocked ? (
						<TriangleAlert className="size-3" strokeWidth={2.6} />
					) : (
						<ListChecks className="size-3" strokeWidth={2.6} />
					)}
				</span>
				<span className="min-w-0 truncate text-[12px] font-medium leading-[18px] tracking-[-0.01em]">
					{task.title}
				</span>
				<Progress percent={task.progress} muted={cancelled} />
				<ChevronDown className="size-3.5 shrink-0 text-muted-foreground/45" strokeWidth={2.4} />
			</PopoverTrigger>

			<PopoverContent side="bottom" align="end" sideOffset={6} className="w-[304px] p-3">
				<div className="flex items-baseline gap-2">
					<span className="min-w-0 flex-1 truncate text-[12px] font-semibold leading-5 tracking-[-0.01em]">
						{task.title}
					</span>
					<span className="shrink-0 font-mono text-[10.5px] tabular-nums text-muted-foreground">
						{task.progress}%
					</span>
				</div>
				{line ? <div className="truncate text-[11px] leading-4 text-muted-foreground">{line}</div> : null}

				<div className="mt-2 border-t border-border/70 pt-1">
					<div className="max-h-[220px] overflow-y-auto">
						{task.steps.map((step) => (
							<div key={step.id} className="flex items-start gap-2 py-[3px]">
								<span className="mt-[3px] flex size-3 shrink-0 items-center justify-center">
									<StepMark status={step.status} />
								</span>
								<div className="min-w-0 flex-1">
									<div
										className={cn(
											"text-[12px] leading-[18px]",
											step.status === "active" ? "text-foreground" : "text-muted-foreground",
											step.status === "skipped" && "line-through decoration-border",
										)}
									>
										{step.text}
									</div>
									{step.status === "active" ? (
										<div className="truncate text-[11px] leading-4 text-muted-foreground/80">
											期望：{step.expectedOutput}
										</div>
									) : null}
								</div>
								{step.evidenceCount > 0 ? (
									<span className="shrink-0 font-mono text-[10px] leading-[18px] text-muted-foreground/60">
										{step.evidenceCount} 证据
									</span>
								) : null}
							</div>
						))}
					</div>

					{task.warnings.length > 0 ? (
						<div className="mt-1 truncate text-[11px] leading-4 text-warning-text">
							警告：{task.warnings[0]}
							{task.warnings.length > 1 ? ` 等 ${task.warnings.length} 条` : ""}
						</div>
					) : null}
					{summary ? <div className="mt-1 text-[10.5px] leading-4 text-muted-foreground/70">{summary}</div> : null}
				</div>
			</PopoverContent>
		</Popover>
	);
}