// The automation editor: name, plan (presets plus picker wheels), task, and
// permissions. Editing happens in place; the footer's save button only lights up
// when something changed.
//
// The page reads as one column of hairline-separated sections rather than a stack
// of cards: a card inside a card is two borders for one idea.
import { ChevronDown, Loader2, Play, Square, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type {
	Automation,
	AutomationAccess,
	AutomationInput,
	SchedulePreviewResponse,
} from "../../contract/automations.ts";
import { describeSchedule } from "../../server/schedule.ts";
import {
	createAutomation,
	deleteAutomation,
	previewSchedule,
	runAutomationNow,
	stopAutomation,
	updateAutomation,
} from "../api.ts";
import {
	defaultDraft,
	describeDistance,
	describeNext,
	draftExpr,
	draftFromSchedule,
	draftToSchedule,
	PLAN_PRESETS,
	type PlanDraft,
	type PlanKind,
	WEEKDAY_NAMES,
} from "../lib/plan.ts";
import { cn } from "../lib/utils.ts";
import { Input } from "../ui/components/input.tsx";
import { Segmented } from "../ui/components/segmented.tsx";
import { Switch } from "../ui/components/switch.tsx";
import { TimeWheel } from "./TimeWheel.tsx";

const HOURS = Array.from({ length: 24 }, (_, index) => index);
const MINUTES = Array.from({ length: 60 }, (_, index) => index);
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
const MONTH_DAYS = Array.from({ length: 31 }, (_, index) => index + 1);
const MINUTE_STEPS = [1, 5, 10, 15, 20, 30, 45];
/** The zone list is short enough to show as-is; the server validates it anyway. */
const TIME_ZONES = [
	Intl.DateTimeFormat().resolvedOptions().timeZone,
	"Asia/Shanghai",
	"Asia/Tokyo",
	"Europe/London",
	"Europe/Berlin",
	"America/New_York",
	"America/Los_Angeles",
	"UTC",
];

const ACCESS_OPTIONS: ReadonlyArray<{ value: AutomationAccess; label: string; detail: string }> = [
	{
		value: "readOnly",
		label: "只读",
		detail: "读取文件、上网查资料。写入、执行、MCP 工具都会被直接拒绝，并把原因写进运行记录。",
	},
	{
		value: "workspace",
		label: "读写",
		detail: "可以修改工作区文件、运行命令、调用已配置的 MCP 工具。无人确认，危险命令仍会被拒绝。",
	},
	{ value: "fullAccess", label: "完全访问", detail: "跳过所有审批。只在这个任务你完全信任时使用。" },
];

const pad = (value: number): string => String(value).padStart(2, "0");

type Advanced = {
	maxRunMinutes: number;
	dailyRunLimit: number;
	dailyCostLimitUsd: number;
	overlap: "skip" | "queue" | "replace";
	catchUp: "none" | "once";
	misfireGraceSeconds: number;
	quietEnabled: boolean;
	quietStart: string;
	quietEnd: string;
};

const DEFAULT_ADVANCED: Advanced = {
	maxRunMinutes: 10,
	dailyRunLimit: 50,
	dailyCostLimitUsd: 2,
	overlap: "skip",
	catchUp: "once",
	misfireGraceSeconds: 600,
	quietEnabled: false,
	quietStart: "22:00",
	quietEnd: "08:00",
};

function advancedOf(automation: Automation): Advanced {
	return {
		maxRunMinutes: automation.maxRunMinutes,
		dailyRunLimit: automation.dailyRunLimit,
		dailyCostLimitUsd: automation.dailyCostLimitUsd,
		overlap: automation.overlap,
		catchUp: automation.catchUp,
		misfireGraceSeconds: automation.misfireGraceSeconds,
		quietEnabled: automation.quietHours !== undefined,
		quietStart: automation.quietHours?.start ?? "22:00",
		quietEnd: automation.quietHours?.end ?? "08:00",
	};
}

function planZone(plan: PlanDraft): string {
	return plan.timeZone;
}

/** The one line under the wheels: when it runs next, or why it cannot. */
function previewLine(preview: SchedulePreviewResponse | null, plan: PlanDraft): string {
	if (preview?.error) return preview.error;
	const next = preview?.next?.[0];
	if (next === undefined) return "正在计算下一次运行…";
	const distance = describeDistance(next);
	return `下次 ${describeNext(next, planZone(plan))}${distance ? ` · ${distance}` : ""}`;
}

/**
 * The line under the title: plan, next run, and the access tier in plain words.
 * A new automation has no plan yet, and its preview line already sits under the
 * wheels, so it gets nothing here.
 */
function metaLine(automation: Automation | null, plan: PlanDraft, access: AutomationAccess): string {
	if (!automation) return "";
	const parts = [describeSchedule(automation.schedule)];
	if (automation.enabled && automation.nextRunAt !== null) {
		parts.push(`下次 ${describeNext(automation.nextRunAt, planZone(plan))}`);
	} else if (automation.pausedReason) {
		parts.push("已暂停");
	} else {
		parts.push("已停用");
	}
	parts.push(ACCESS_OPTIONS.find((option) => option.value === access)?.label ?? "");
	return parts.filter((part) => part.length > 0).join(" · ");
}

export type FormSeed = { name: string; prompt: string; plan: PlanDraft; access?: AutomationAccess };

type AutomationFormProps = {
	/** Null while creating. */
	automation: Automation | null;
	/** Prefilled values for a new automation; a new object re-seeds the form. */
	seed?: FormSeed;
	/** Rendered above the fields, inside the scroll area (the template rows). */
	header?: ReactNode;
	onSaved(automation: Automation): void;
	onDeleted(): void;
	onRun(): void;
	/** Rendered after the settings, inside the same scroll area (run history). */
	children?: ReactNode;
};

export function AutomationForm({ automation, seed, header, onSaved, onDeleted, onRun, children }: AutomationFormProps) {
	const [name, setName] = useState("");
	const [prompt, setPrompt] = useState("");
	const [plan, setPlan] = useState<PlanDraft>(defaultDraft);
	const [access, setAccess] = useState<AutomationAccess>("readOnly");
	const [advanced, setAdvanced] = useState<Advanced>(DEFAULT_ADVANCED);
	const [showAdvanced, setShowAdvanced] = useState(false);
	const [preview, setPreview] = useState<SchedulePreviewResponse | null>(null);
	const [saving, setSaving] = useState(false);
	const [starting, setStarting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [dirty, setDirty] = useState(false);
	const [confirmDelete, setConfirmDelete] = useState(false);
	/** Preview responses can arrive out of order; only the newest matters. */
	const previewToken = useRef(0);

	// A hand-written step such as every 7 minutes is not one of the presets;
	// keeping the current value in the list lets the wheel show it.
	const minuteSteps = useMemo(
		() => [...new Set([...MINUTE_STEPS, plan.everyMinutes])].sort((left, right) => left - right),
		[plan.everyMinutes],
	);

	// Reset when a different automation is selected, or when the user asks for a
	// template. Keyed on the id so a list refresh does not wipe an edit.
	useEffect(() => {
		if (!automation) {
			setName(seed?.name ?? "");
			setPrompt(seed?.prompt ?? "");
			setPlan(seed?.plan ?? defaultDraft());
			setAccess(seed?.access ?? "readOnly");
			setAdvanced(DEFAULT_ADVANCED);
			setDirty(seed !== undefined);
			setError(null);
			setConfirmDelete(false);
			return;
		}
		setName(automation.name);
		setPrompt(automation.prompt);
		setPlan(draftFromSchedule(automation.schedule));
		setAccess(automation.access);
		setAdvanced(advancedOf(automation));
		setDirty(false);
		setError(null);
		setConfirmDelete(false);
	}, [automation?.id, seed]);

	// Ask the server for validation and the next five instants, debounced so a
	// wheel drag does not flood it.
	useEffect(() => {
		const schedule = draftToSchedule(plan);
		const token = previewToken.current + 1;
		previewToken.current = token;
		const timer = window.setTimeout(() => {
			void previewSchedule(schedule)
				.then((response) => {
					if (previewToken.current === token) setPreview(response);
				})
				.catch(() => {
					if (previewToken.current === token) setPreview(null);
				});
		}, 180);
		return () => window.clearTimeout(timer);
	}, [plan]);

	const touch = (): void => setDirty(true);

	const patchPlan = (next: Partial<PlanDraft>): void => {
		setPlan((current) => ({ ...current, ...next }));
		touch();
	};

	const choosePreset = (kind: PlanKind): void => {
		if (kind === "custom") {
			patchPlan({ kind, expr: draftExpr(plan) ?? plan.expr });
			return;
		}
		patchPlan({ kind });
	};

	const canSave = useMemo(() => {
		if (!name.trim() || !prompt.trim()) return false;
		if (preview?.error) return false;
		return (preview?.next?.length ?? 0) > 0 || plan.kind === "once";
	}, [name, prompt, preview, plan.kind]);

	const save = async (): Promise<void> => {
		if (saving || !canSave) return;
		setSaving(true);
		setError(null);
		const input: AutomationInput = {
			name: name.trim(),
			prompt: prompt.trim(),
			schedule: draftToSchedule(plan),
			access,
			extraTools: [],
			maxRunMinutes: advanced.maxRunMinutes,
			dailyRunLimit: advanced.dailyRunLimit,
			dailyCostLimitUsd: advanced.dailyCostLimitUsd,
			overlap: advanced.overlap,
			catchUp: advanced.catchUp,
			misfireGraceSeconds: advanced.misfireGraceSeconds,
			quietHours: advanced.quietEnabled
				? { start: advanced.quietStart, end: advanced.quietEnd }
				: automation
					? null
					: undefined,
		};
		try {
			const saved = automation ? await updateAutomation(automation.id, input) : await createAutomation(input);
			setDirty(false);
			onSaved(saved);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setSaving(false);
		}
	};

	const runNow = async (): Promise<void> => {
		if (!automation || starting) return;
		setStarting(true);
		setError(null);
		try {
			await runAutomationNow(automation.id);
			onRun();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setStarting(false);
		}
	};

	const running = automation?.lastRun?.status === "running";

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<div className="min-h-0 flex-1 overflow-y-auto">
				<div className="mx-auto w-full max-w-[660px] px-6 pb-8 pt-4">
					{header}

					<div className="flex items-start gap-3">
						<input
							value={name}
							onChange={(event) => {
								setName(event.target.value);
								touch();
							}}
							placeholder="给这个自动化起个名字"
							aria-label="自动化名称"
							className="min-w-0 flex-1 bg-transparent text-[19px] font-semibold leading-7 tracking-[-0.01em] outline-none placeholder:text-muted-foreground/40"
						/>
						{automation ? (
							<div className="pt-1">
								<Switch
									checked={automation.enabled && !automation.pausedReason}
									aria-label="启用自动化"
									onCheckedChange={(enabled) => {
										void updateAutomation(automation.id, { enabled }).then(onSaved).catch((cause: unknown) => {
											setError(cause instanceof Error ? cause.message : String(cause));
										});
									}}
								/>
							</div>
						) : null}
					</div>

					{metaLine(automation, plan, access) ? (
						<p className="mt-0.5 text-[11.5px] leading-5 text-muted-foreground/60">
							{metaLine(automation, plan, access)}
						</p>
					) : null}

					{automation && automation.schedule.kind === "once" && automation.nextRunAt === null ? (
						<p className="mt-2 rounded-[10px] bg-secondary/40 px-3 py-2 text-[12px] leading-5 text-muted-foreground">
							这次单次运行已经过去了。改一个更晚的时间，开关才会重新生效。
						</p>
					) : null}

					{automation?.pausedReason === "failures" ? (
						<p className="mt-2 rounded-[10px] bg-amber-500/10 px-3 py-2 text-[12px] leading-5 text-amber-700 dark:text-amber-300">
							连续 3 次运行失败，已自动暂停。修好后打开上面的开关即可恢复。
						</p>
					) : null}

					{/* Plan */}
					<section className="mt-6 border-t border-border/60 pt-4">
						<div className="mb-2 flex items-baseline justify-between">
							<h3 className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted-foreground/70">
								计划
							</h3>
							<select
								value={plan.timeZone}
								onChange={(event) => patchPlan({ timeZone: event.target.value })}
								className="rounded-[7px] border border-transparent bg-transparent px-1.5 py-0.5 text-[11px] text-muted-foreground outline-none transition-colors hover:border-border/70 focus-visible:border-ring"
								aria-label="时区"
							>
								{timeZoneOptions(plan.timeZone).map((zone) => (
									<option key={zone} value={zone}>
										{zone}
									</option>
								))}
							</select>
						</div>

						<div className="flex flex-wrap gap-1.5">
							{PLAN_PRESETS.map((preset) => (
								<button
									key={preset.kind}
									type="button"
									aria-pressed={plan.kind === preset.kind}
									onClick={() => choosePreset(preset.kind)}
									className={cn(
										"h-7 rounded-full px-3 text-[12px] transition-colors duration-150",
										plan.kind === preset.kind
											? "bg-foreground text-background"
											: "bg-secondary/60 text-muted-foreground hover:bg-secondary hover:text-foreground",
									)}
								>
									{preset.label}
								</button>
							))}
						</div>

						<div className="mt-3">
							{plan.kind === "custom" ? (
								<div className="space-y-1.5">
									<Input
										value={plan.expr}
										onChange={(event) => patchPlan({ expr: event.target.value })}
										placeholder="0 9 * * 1-5"
										className="font-mono text-[13px]"
										aria-label="cron 表达式"
									/>
									<p className="text-[11px] leading-4 text-muted-foreground/60">
										5 段：分 时 日 月 星期。支持 * , - /，例如 0 9 * * 1-5。
									</p>
								</div>
							) : plan.kind === "once" ? (
								<div className="flex items-center gap-3">
									<input
										type="date"
										value={plan.date}
										onChange={(event) => patchPlan({ date: event.target.value })}
										aria-label="运行日期"
										className="h-9 rounded-[10px] border border-input bg-card/50 px-3 text-[13px] outline-none focus-visible:border-ring"
									/>
									<div className="flex flex-1 gap-2">
										<TimeWheel
											label="小时"
											values={HOURS}
											value={plan.hour}
											format={pad}
											onChange={(hour) => patchPlan({ hour })}
										/>
										<TimeWheel
											label="分钟"
											values={MINUTES}
											value={plan.minute}
											format={pad}
											onChange={(minute) => patchPlan({ minute })}
										/>
									</div>
								</div>
							) : plan.kind === "everyMinutes" ? (
								<div className="flex justify-center">
									<TimeWheel
										label="分钟"
										values={minuteSteps}
										value={plan.everyMinutes}
										format={(value) => `每 ${value}`}
										onChange={(everyMinutes) => patchPlan({ everyMinutes })}
										className="max-w-[160px]"
									/>
								</div>
							) : (
								<div className="flex gap-1">
									{plan.kind === "weekly" ? (
										<TimeWheel
											label="星期"
											values={WEEKDAYS}
											value={plan.weekday}
											format={(value) => WEEKDAY_NAMES[value] ?? String(value)}
											onChange={(weekday) => patchPlan({ weekday })}
										/>
									) : null}
									{plan.kind === "monthly" ? (
										<TimeWheel
											label="日"
											values={MONTH_DAYS}
											value={plan.day}
											format={(value) => `${value} 日`}
											onChange={(day) => patchPlan({ day })}
										/>
									) : null}
									<TimeWheel
										label="小时"
										values={HOURS}
										value={plan.hour}
										format={pad}
										onChange={(hour) => patchPlan({ hour })}
									/>
									<TimeWheel
										label="分钟"
										values={MINUTES}
										value={plan.minute}
										format={pad}
										onChange={(minute) => patchPlan({ minute })}
									/>
								</div>
							)}
						</div>

						<p
							className={cn(
								"mt-2 text-[12px] leading-5",
								preview?.error ? "text-destructive-text" : "text-foreground/75",
							)}
						>
							{previewLine(preview, plan)}
							{preview?.next && preview.next.length > 1 ? (
								<span className="text-muted-foreground/50">
									{" "}
									· 之后 {preview.next.slice(1, 3).map((at) => describeNext(at, planZone(plan))).join(" / ")}
								</span>
							) : null}
						</p>
					</section>

					{/* Task */}
					<section className="mt-5 border-t border-border/60 pt-4">
						<h3 className="mb-2 text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted-foreground/70">
							任务
						</h3>
						<textarea
							value={prompt}
							onChange={(event) => {
								setPrompt(event.target.value);
								touch();
							}}
							rows={5}
							placeholder="每次运行要让 agent 做什么？可用 {{lastRun}} {{now}} {{workspace}}"
							aria-label="任务描述"
							className="w-full resize-y rounded-[12px] border border-border/70 bg-card/50 px-3 py-2.5 text-[13px] leading-6 outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/40 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25"
						/>
						<p className="mt-1.5 text-[11px] leading-4 text-muted-foreground/55">
							每次运行都是一个新会话，上一轮的结论会自动带进上下文。
						</p>
					</section>

					{/* Access */}
					<section className="mt-5 border-t border-border/60 pt-4">
						<h3 className="mb-2 text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted-foreground/70">
							权限
						</h3>
						<Segmented
							aria-label="权限档"
							value={access}
							onChange={(value) => {
								setAccess(value);
								touch();
							}}
							options={ACCESS_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
						/>
						<p className="mt-2 text-[11.5px] leading-5 text-muted-foreground/70">
							{ACCESS_OPTIONS.find((option) => option.value === access)?.detail}
						</p>
					</section>

					{/* Advanced */}
					<section className="mt-5 border-t border-border/60 pt-4">
						<button
							type="button"
							onClick={() => setShowAdvanced((value) => !value)}
							className="flex items-center gap-1.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:text-foreground"
						>
							<ChevronDown
								className={cn("size-3.5 transition-transform duration-200", showAdvanced && "rotate-180")}
							/>
							更多设置
						</button>
						<div className="disclose mt-0" data-open={showAdvanced}>
							<div>
								<div className="mt-2.5 grid gap-x-4 gap-y-3 sm:grid-cols-2">
									<AdvancedRow label="单次超时（分钟）">
										<NumberField
											value={advanced.maxRunMinutes}
											min={1}
											max={120}
											onChange={(value) => {
												setAdvanced((current) => ({ ...current, maxRunMinutes: value }));
												touch();
											}}
										/>
									</AdvancedRow>
									<AdvancedRow label="每日次数上限（0 = 不限）">
										<NumberField
											value={advanced.dailyRunLimit}
											min={0}
											max={1000}
											onChange={(value) => {
												setAdvanced((current) => ({ ...current, dailyRunLimit: value }));
												touch();
											}}
										/>
									</AdvancedRow>
									<AdvancedRow label="每日成本上限（美元，0 = 不限）">
										<NumberField
											value={advanced.dailyCostLimitUsd}
											min={0}
											max={1000}
											step={0.5}
											onChange={(value) => {
												setAdvanced((current) => ({ ...current, dailyCostLimitUsd: value }));
												touch();
											}}
										/>
									</AdvancedRow>
									<AdvancedRow label="错过触发">
										<select
											value={advanced.catchUp}
											onChange={(event) => {
												setAdvanced((current) => ({
													...current,
													catchUp: event.target.value as Advanced["catchUp"],
												}));
												touch();
											}}
											className="h-8 w-full rounded-[8px] border border-input bg-card/50 px-2 text-[12px] outline-none"
										>
											<option value="once">宽限期内补跑一次</option>
											<option value="none">不补跑</option>
										</select>
									</AdvancedRow>
									<AdvancedRow label="上一次还在运行时">
										<select
											value={advanced.overlap}
											onChange={(event) => {
												setAdvanced((current) => ({
													...current,
													overlap: event.target.value as Advanced["overlap"],
												}));
												touch();
											}}
											className="h-8 w-full rounded-[8px] border border-input bg-card/50 px-2 text-[12px] outline-none"
										>
											<option value="skip">跳过这一次</option>
											<option value="queue">排队等它结束</option>
											<option value="replace">停止旧的，运行新的</option>
										</select>
									</AdvancedRow>
									<AdvancedRow label="宽限期（分钟）">
										<NumberField
											value={Math.round(advanced.misfireGraceSeconds / 60)}
											min={0}
											max={60}
											onChange={(value) => {
												setAdvanced((current) => ({ ...current, misfireGraceSeconds: value * 60 }));
												touch();
											}}
										/>
									</AdvancedRow>
									<div className="sm:col-span-2">
										<div className="flex items-center justify-between">
											<span className="text-[12px] text-muted-foreground">静默时段</span>
											<Switch
												checked={advanced.quietEnabled}
												aria-label="启用静默时段"
												onCheckedChange={(checked) => {
													setAdvanced((current) => ({ ...current, quietEnabled: checked }));
													touch();
												}}
											/>
										</div>
										{advanced.quietEnabled ? (
											<div className="mt-1.5 flex items-center gap-2">
												<input
													type="time"
													value={advanced.quietStart}
													onChange={(event) => {
														setAdvanced((current) => ({ ...current, quietStart: event.target.value }));
														touch();
													}}
													aria-label="静默开始"
													className="h-8 rounded-[8px] border border-input bg-card/50 px-2 text-[12px] outline-none"
												/>
												<span className="text-[11px] text-muted-foreground">到</span>
												<input
													type="time"
													value={advanced.quietEnd}
													onChange={(event) => {
														setAdvanced((current) => ({ ...current, quietEnd: event.target.value }));
														touch();
													}}
													aria-label="静默结束"
													className="h-8 rounded-[8px] border border-input bg-card/50 px-2 text-[12px] outline-none"
												/>
												<span className="text-[11px] text-muted-foreground/60">落在其中的触发会跳过</span>
											</div>
										) : null}
									</div>
								</div>
							</div>
						</div>
					</section>

					{error ? <p className="mt-3 text-[12px] leading-5 text-destructive-text">{error}</p> : null}

					{children}
				</div>
			</div>

			{/* Footer: the only persistent controls, so the form can be long. */}
			<div className="shrink-0 border-t border-border/60 px-6 py-2.5">
				<div className="mx-auto flex w-full max-w-[660px] items-center gap-1.5">
					{automation ? (
						<>
							{running ? (
								<button
									type="button"
									onClick={() => {
										void stopAutomation(automation.id).then(onRun).catch((cause: unknown) => {
											setError(cause instanceof Error ? cause.message : String(cause));
										});
									}}
									className="inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] text-foreground/80 transition-colors hover:bg-secondary hover:text-foreground"
								>
									<Square className="size-3" />
									停止
								</button>
							) : (
								<button
									type="button"
									disabled={starting}
									onClick={() => void runNow()}
									className="inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] text-foreground/80 transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50"
								>
									{starting ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
									{starting ? "正在启动" : "运行一次"}
								</button>
							)}
							<button
								type="button"
								onClick={() => {
									if (!confirmDelete) {
										setConfirmDelete(true);
										return;
									}
									void deleteAutomation(automation.id).then(onDeleted);
								}}
								onBlur={() => setConfirmDelete(false)}
								className={cn(
									"inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] transition-colors",
									confirmDelete
										? "bg-destructive text-destructive-foreground"
										: "text-muted-foreground hover:bg-secondary hover:text-foreground",
								)}
							>
								<Trash2 className="size-3.5" />
								{confirmDelete ? "确认删除" : "删除"}
							</button>
						</>
					) : null}
					<div className="flex-1" />
					<span className="text-[11px] text-muted-foreground/50">{dirty ? "有未保存的修改" : ""}</span>
					<button
						type="button"
						disabled={!dirty || !canSave || saving}
						onClick={() => void save()}
						className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-foreground px-3 text-[12px] font-medium text-background transition-opacity disabled:opacity-35"
					>
						{saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
						{automation ? "保存" : "创建"}
					</button>
				</div>
			</div>
		</div>
	);
}

/** The zone the plan is written in, plus the fixed list, without duplicates. */
function timeZoneOptions(zone: string): readonly string[] {
	return TIME_ZONES.includes(zone) ? TIME_ZONES : [zone, ...TIME_ZONES];
}

function AdvancedRow({ label, children }: { label: string; children: ReactNode }) {
	return (
		<label className="block">
			<span className="mb-1 block text-[12px] text-muted-foreground">{label}</span>
			{children}
		</label>
	);
}

function NumberField({
	value,
	min,
	max,
	step = 1,
	onChange,
}: {
	value: number;
	min: number;
	max: number;
	step?: number;
	onChange: (value: number) => void;
}) {
	return (
		<input
			type="number"
			value={value}
			min={min}
			max={max}
			step={step}
			onChange={(event) => {
				const parsed = Number(event.target.value);
				if (!Number.isFinite(parsed)) return;
				onChange(Math.min(Math.max(parsed, min), max));
			}}
			className="h-8 w-full rounded-[8px] border border-input bg-card/50 px-2 text-[12px] tabular-nums outline-none focus-visible:border-ring"
		/>
	);
}
