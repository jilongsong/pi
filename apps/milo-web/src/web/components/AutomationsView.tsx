// The automation workspace: the list that lives in the left column and the
// editor that fills the rest. Creating starts from a template, so the first
// useful automation takes three interactions: a card, a time, and save.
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
function statusColor(automation: Automation): string {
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

function lastRunLabel(automation: Automation): string {
	if (automation.pausedReason === "failures") return "已暂停";
	if (!automation.enabled) return "已停用";
	const run = automation.lastRun;
	if (!run) return "还没运行";
	switch (run.status) {
		case "running":
			return "运行中";
		case "ok":
			return "上次完成";
		case "attention":
			return "上次需关注";
		case "failed":
			return "上次失败";
		case "aborted":
			return "上次已停止";
		case "skipped":
			return "上次已跳过";
		case "queued":
			return "排队中";
	}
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
			className={cn(
				"w-full rounded-[9px] px-2 py-1.5 text-left transition-colors duration-150",
				active ? "bg-selected" : "hover:bg-selected-hover",
			)}
		>
			<div className="flex items-center gap-1.5">
				<span className={cn("size-1.5 shrink-0 rounded-full", statusColor(automation))} />
				<span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{automation.name}</span>
			</div>
			<div className="mt-0.5 pl-3 text-[11px] leading-4 text-muted-foreground/70">
				{describeSchedule(automation.schedule)}
			</div>
			<div className="pl-3 text-[10.5px] leading-4 text-muted-foreground/45">
				{automation.enabled && automation.nextRunAt !== null
					? `下次 ${describeNext(automation.nextRunAt, planZone(automation))}`
					: lastRunLabel(automation)}
			</div>
		</button>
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
			setError(cause instanceof Error ? cause.message : String(cause));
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

	const chooseTemplate = (template: Template): void => {
		setSelected(null);
		setSeed({ name: template.name, prompt: template.prompt, plan: template.plan, access: template.access });
	};

	const startNew = (): void => {
		setSelected(null);
		setSeed(null);
	};

	return (
		<div className="flex min-h-0 flex-1">
			<aside className="flex w-[238px] shrink-0 flex-col overflow-y-auto border-r border-border/60 px-2 py-2">
				<button
					type="button"
					onClick={startNew}
					className="flex h-8 w-full items-center gap-2 rounded-[8px] px-2 text-[12.5px] text-muted-foreground transition-colors hover:bg-selected-hover hover:text-foreground"
				>
					<Plus className="size-3.5" />
					新建自动化
				</button>
				<div className="mt-1.5 flex flex-col gap-0.5">
					{loading ? (
						<div className="flex items-center gap-2 px-2 py-3 text-[11.5px] text-muted-foreground/60">
							<Loader2 className="size-3.5 animate-spin" />
							正在读取…
						</div>
					) : data && data.automations.length === 0 ? (
						<p className="px-2 py-3 text-[11.5px] leading-5 text-muted-foreground/60">
							还没有自动化。右侧挑一个模板，改一下时间就能用。
						</p>
					) : (
						data?.automations.map((automation) => (
							<Row
								key={automation.id}
								automation={automation}
								active={automation.id === selected}
								onSelect={() => {
									setSelected(automation.id);
									setSeed(null);
								}}
							/>
						))
					)}
				</div>
				{data?.scheduler ? (
					<p className="mt-auto px-2 pt-3 text-[10px] leading-4 text-muted-foreground/40">
						{data.scheduler.running > 0 ? `${data.scheduler.running} 个运行中 · ` : ""}
						{data.scheduler.queued > 0 ? `${data.scheduler.queued} 个排队 · ` : ""}
						{data.scheduler.nextFireAt === null ? "没有待运行的计划" : "调度器已就绪"}
					</p>
				) : null}
			</aside>

			<div className="flex min-w-0 flex-1 flex-col">
				{selected === null ? (
					<TemplateStrip onChoose={chooseTemplate} active={seed?.name} />
				) : null}
				<div className="flex min-h-0 flex-1 flex-col">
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
							onSaved={(created) => {
								setSelected(created.id);
								setSeed(null);
								void refresh();
							}}
							onDeleted={() => undefined}
							onRun={() => undefined}
						/>
					)}
				</div>
				{error ? (
					<p className="shrink-0 border-t border-border/60 px-6 py-2 text-[11.5px] text-destructive">{error}</p>
				) : null}
			</div>
		</div>
	);
}

/** Three starting points; choosing one fills the form to the right. */
function TemplateStrip({ onChoose, active }: { onChoose: (template: Template) => void; active?: string }) {
	return (
		<div className="shrink-0 px-6 pt-4">
			<div className="flex items-baseline justify-between">
				<h2 className="text-[13px] font-semibold tracking-[-0.01em]">新建自动化</h2>
				<span className="text-[11px] text-muted-foreground/50">从模板开始，或直接填写下面的表单</span>
			</div>
			<div className="mt-2 grid gap-2 sm:grid-cols-3">
				{TEMPLATES.map((template) => (
					<button
						key={template.name}
						type="button"
						onClick={() => onChoose(template)}
						className={cn(
							"rounded-[12px] border p-2.5 text-left transition-colors duration-150",
							active === template.name
								? "border-primary/50 bg-primary/[0.05]"
								: "border-border/70 hover:bg-secondary/30",
						)}
					>
						<span className="block text-[12.5px] font-medium">{template.name}</span>
						<span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground/70">
							{template.hint}
						</span>
					</button>
				))}
			</div>
		</div>
	);
}
