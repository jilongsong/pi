// The automation workspace: the list of plans on the left, the editor for the
// chosen one on the right. Creating starts from a template row, so the first
// useful automation takes three interactions: a row, a time, and save.
import { Loader2, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type {
	Automation,
	AutomationAccess,
	AutomationRun,
	AutomationsResponse,
} from "../../contract/automations.ts";
import { describeSchedule } from "../../server/schedule.ts";
import { fetchAutomationRuns, fetchAutomations } from "../api.ts";
import { defaultDraft, describeNext, type PlanDraft } from "../lib/plan.ts";
import { cn } from "../lib/utils.ts";
import { failureText } from "../lib/failure.ts";
import { useStore } from "../store.ts";
import { AutomationForm, type FormSeed } from "./AutomationForm.tsx";
import { AutomationRuns } from "./AutomationRuns.tsx";

type Template = {
	name: string;
	hint: string;
	plan: PlanDraft;
	access: AutomationAccess;
	prompt: string;
};

const TEMPLATES: readonly Template[] = [
	{
		name: "每日站会摘要",
		hint: "每天 09:00",
		plan: { ...defaultDraft(), kind: "daily", hour: 9, minute: 0 },
		access: "readOnly",
		prompt:
			"看一下 {{workspace}} 自 {{lastRun}} 以来的改动：git status 与最近的 git log。用不超过 5 行总结改了什么、有什么风险、我接下来该先做什么。",
	},
	{
		name: "每周依赖巡检",
		hint: "每周一 10:00",
		plan: { ...defaultDraft(), kind: "weekly", weekday: 1, hour: 10, minute: 0 },
		access: "readOnly",
		prompt:
			"检查 {{workspace}} 里过期的依赖（package.json 与锁文件）。只列出值得处理的，不要升级。一切正常就用一句话说明。",
	},
	{
		name: "半小时健康检查",
		hint: "每 30 分钟",
		plan: { ...defaultDraft(), kind: "everyMinutes", everyMinutes: 30 },
		access: "workspace",
		prompt:
			"检查 {{workspace}} 是否仍然健康：运行项目已有的类型检查或测试命令。只有失败时才把原因写进 report，并把 status 设为 attention。",
	},
];

function planZone(automation: Automation): string {
	return automation.schedule.kind === "cron"
		? automation.schedule.timeZone
		: Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The dot before a row's name: what the last run says about this automation. */
function statusDot(automation: Automation): string {
	if (automation.pausedReason) return "bg-amber-500";
	switch (automation.lastRun?.status) {
		case "running":
			return "bg-sky-500 animate-pulse";
		case "attention":
			return "bg-amber-500";
		case "failed":
		case "aborted":
			return "bg-red-500";
		case "ok":
			return "bg-emerald-500";
		default:
			return "bg-muted-foreground/35";
	}
}

/** The row's second line: what the plan does, then what last happened. */
function rowMeta(automation: Automation): string {
	const plan = describeSchedule(automation.schedule);
	const run = automation.lastRun;
	if (automation.pausedReason === "failures") return `${plan} · 连续失败已暂停`;
	if (!automation.enabled) return `${plan} · 已停用`;
	switch (run?.status) {
		case "ok":
			return `${plan} · 上次完成`;
		case "attention":
			return `${plan} · 上次需关注`;
		case "failed":
			return `${plan} · 上次失败`;
		case "aborted":
			return `${plan} · 上次已停止`;
		case "running":
			return `${plan} · 正在运行`;
		case "skipped":
			return `${plan} · 上次已跳过`;
		default:
			return `${plan} · 还没运行`;
	}
}

/** A plan that is on and scheduled shows when; anything else shows why not. */
function rowTrailing(automation: Automation): string {
	if (automation.enabled && automation.nextRunAt !== null) {
		return describeNext(automation.nextRunAt, planZone(automation));
	}
	return automation.pausedReason ? "已暂停" : "已停用";
}

function Row({
	automation,
	active,
	onSelect,
}: {
	automation: Automation;
	active: boolean;
	onSelect: () => void;
}) {
	return (
		<button
			type="button"
			onClick={onSelect}
			aria-current={active ? "true" : undefined}
			className={cn(
				"w-full rounded-[9px] px-2 py-[7px] text-left transition-colors duration-150",
				active ? "bg-selected" : "hover:bg-selected-hover",
			)}
		>
			<div className="flex items-center gap-2">
				<span className={cn("size-1.5 shrink-0 rounded-full", statusDot(automation))} />
				<span className="min-w-0 flex-1 truncate text-[12.5px] font-medium leading-5">{automation.name}</span>
				<span className="shrink-0 text-[10.5px] tabular-nums leading-4 text-muted-foreground/50">
					{rowTrailing(automation)}
				</span>
			</div>
			<div className="truncate pl-[14px] text-[11px] leading-4 text-muted-foreground/55">
				{rowMeta(automation)}
			</div>
		</button>
	);
}

/** The three starting points, as rows: a row reads faster than a card grid. */
function TemplateRows({ active, onChoose }: { active?: string; onChoose: (template: Template) => void }) {
	return (
		<section className="mb-5">
			<div className="flex items-baseline justify-between">
				<span className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted-foreground/70">
					模板
				</span>
				<span className="text-[11px] text-muted-foreground/50">挑一个，改时间和任务就能用</span>
			</div>
			<div className="mt-1">
				{TEMPLATES.map((template) => (
					<button
						key={template.name}
						type="button"
						onClick={() => onChoose(template)}
						className={cn(
							"group flex h-9 w-full items-center gap-3 rounded-[9px] px-2 text-left transition-colors duration-150",
							active === template.name ? "bg-selected" : "hover:bg-selected-hover",
						)}
					>
						<span className="min-w-0 flex-1 truncate text-[13px] leading-5">{template.name}</span>
						<span className="shrink-0 text-[11px] text-muted-foreground/55">{template.hint}</span>
					</button>
				))}
			</div>
		</section>
	);
}

export function AutomationsView({ onOpenSession }: { onOpenSession: (sessionId: string) => void }) {
	const version = useStore((state) => state.automationVersion);
	const [data, setData] = useState<AutomationsResponse | null>(null);
	const [selected, setSelected] = useState<string | null>(null);
	const [seed, setSeed] = useState<FormSeed | null>(null);
	const [runs, setRuns] = useState<AutomationRun[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);

	const refresh = useCallback(async (): Promise<void> => {
		try {
			setData(await fetchAutomations());
			setError(null);
		} catch (cause) {
			setError(failureText(cause));
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void refresh();
	}, [refresh, version]);

	const current = data?.automations.find((automation) => automation.id === selected) ?? null;

	// A deleted automation drops the selection instead of showing a stale editor.
	useEffect(() => {
		if (selected !== null && data && !data.automations.some((entry) => entry.id === selected)) {
			setSelected(null);
		}
	}, [data, selected]);

	useEffect(() => {
		const id = current?.id;
		if (!id) {
			setRuns([]);
			return;
		}
		let cancelled = false;
		void fetchAutomationRuns(id)
			.then((list) => {
				if (!cancelled) setRuns(list);
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [current?.id, version]);

	const startNew = (template?: Template): void => {
		setSelected(null);
		setSeed(
			template
				? { name: template.name, prompt: template.prompt, plan: template.plan, access: template.access }
				: null,
		);
	};

	return (
		<div className="flex min-h-0 flex-1">
			<aside className="flex w-[252px] shrink-0 flex-col border-r border-border/60">
				<div className="px-2 pb-1 pt-2">
					<button
						type="button"
						onClick={() => startNew()}
						className={cn(
							"flex h-9 w-full items-center gap-2.5 rounded-[8px] px-2 text-left text-[13px] transition-colors duration-150",
							selected === null
								? "bg-selected text-foreground"
								: "text-foreground/80 hover:bg-selected-hover hover:text-foreground",
						)}
					>
						<Plus className="size-4 shrink-0 text-muted-foreground" />
						<span className="min-w-0 flex-1 truncate leading-5">新建自动化</span>
					</button>
				</div>

				<div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
					{loading ? (
						<div className="flex items-center gap-2 px-2 py-3 text-[11.5px] text-muted-foreground/60">
							<Loader2 className="size-3.5 animate-spin" />
							正在读取…
						</div>
					) : data && data.automations.length === 0 ? (
						<p className="px-2 pb-2 pt-1 text-[11.5px] leading-5 text-muted-foreground/60">
							还没有自动化。右侧挑一个模板，改一下时间就能用。
						</p>
					) : (
						<div className="flex flex-col gap-0.5">
							{data?.automations.map((automation) => (
								<Row
									key={automation.id}
									automation={automation}
									active={automation.id === selected}
									onSelect={() => {
										setSelected(automation.id);
										setSeed(null);
									}}
								/>
							))}
						</div>
					)}
				</div>

				{data?.scheduler ? (
					<p className="shrink-0 border-t border-border/50 px-3 py-2 text-[10px] leading-4 text-muted-foreground/45">
						{data.scheduler.running > 0 ? `${data.scheduler.running} 个运行中` : "空闲"}
						{data.scheduler.queued > 0 ? ` · ${data.scheduler.queued} 个排队` : ""}
						{data.scheduler.nextFireAt === null ? " · 没有待运行的计划" : ""}
					</p>
				) : null}
			</aside>

			<div className="flex min-w-0 flex-1 flex-col">
				{current ? (
					<AutomationForm
						automation={current}
						onSaved={() => void refresh()}
						onDeleted={() => {
							setSelected(null);
							void refresh();
						}}
						onRun={() => void refresh()}
					>
						<AutomationRuns automation={current} runs={runs} onOpenSession={onOpenSession} />
					</AutomationForm>
				) : (
					<AutomationForm
						automation={null}
						seed={seed ?? undefined}
						header={<TemplateRows active={seed?.name} onChoose={startNew} />}
						onSaved={(created) => {
							setSelected(created.id);
							setSeed(null);
							void refresh();
						}}
						onDeleted={() => undefined}
						onRun={() => undefined}
					/>
				)}

				{error ? (
					<p className="shrink-0 border-t border-border/50 px-6 py-2 text-[11.5px] leading-5 text-destructive-text">
						{error}
					</p>
				) : null}
			</div>
		</div>
	);
}
