// The workbench: one page for every project at once.
//
// The dark card is what needs a person right now — an approval about to expire,
// else the run that is going — and the rest of the page is the standing picture:
// three counts, the projects that are not in focus, the runs that happen without
// you. The inbox is a round envelope in the corner because "waiting for you" is
// rare compared with "here is where everything is".
//
// The board comes from `GET /api/v1/workbench/board`; see docs/workbench.md.
import { ArrowUp, PencilLine } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { WorkbenchBoard, WorkbenchFocus, WorkbenchProject, WorkbenchProjectState } from "../../contract/workbench.ts";
import { useSessionActions } from "../lib/useSessionActions.ts";
import { remainingText, useTick } from "../lib/useTick.ts";
import { cn } from "../lib/utils.ts";
import { useWorkbench } from "../lib/useWorkbench.ts";
import { useStore } from "../store.ts";
import { WorkbenchCardDialog } from "./WorkbenchCardDialog.tsx";
import { WorkbenchInbox } from "./WorkbenchInbox.tsx";

/** One pill per state; the only place a project's state becomes a color. */
const STATE: Record<WorkbenchProjectState, string> = {
	waiting: "bg-destructive/12 text-destructive-text",
	running: "bg-running-text/12 text-running-text",
	blocked: "bg-warning-text/15 text-warning-text",
	due: "bg-destructive/12 text-destructive-text",
	active: "bg-secondary text-muted-foreground",
	idle: "bg-secondary text-muted-foreground",
};

const STATE_LABEL: Record<WorkbenchProjectState, string> = {
	waiting: "待答复",
	running: "运行中",
	blocked: "有阻塞",
	due: "到期",
	active: "进行中",
	idle: "无任务",
};

const CARD =
	"rounded-[16px] bg-surface shadow-[0_0_0_0.5px_rgb(0_0_0/0.04),0_1px_2px_rgb(0_0_0/0.04),0_8px_24px_-14px_rgb(0_0_0/0.16)]";

export function WorkbenchView() {
	const { board, error, decide } = useWorkbench();
	const [inboxOpen, setInboxOpen] = useState(false);
	const [editing, setEditing] = useState<WorkbenchProject | null>(null);
	const setView = useStore((state) => state.setView);
	const { open: openSession } = useSessionActions();

	const open = (sessionId: string | null): void => {
		if (!sessionId) return;
		setView("thread");
		void openSession(sessionId);
	};

	return (
		<div className="flex min-h-0 flex-1 flex-col bg-secondary/40">
			<div className="min-h-0 flex-1 overflow-y-auto">
				<div className="mx-auto w-full max-w-[900px] px-7 pb-6 pt-4">
					<div className="mb-3 flex items-center gap-3">
						<div className="min-w-0 flex-1 text-[11.5px] font-medium text-muted-foreground">
							{greeting()} · {today()}
						</div>
						<WorkbenchInbox
							open={inboxOpen}
							onOpenChange={setInboxOpen}
							inputs={board?.inputs ?? []}
							onDecide={(id, decision) => void decide(id, decision)}
						/>
					</div>

					{board ? (
						<Board
							body={board}
							onOpenInbox={() => setInboxOpen(true)}
							onOpen={open}
							onEdit={setEditing}
							onOpenAutomations={() => setView("automations")}
						/>
					) : (
						<Skeleton error={error} />
					)}
				</div>
			</div>
			<div className="sticky bottom-0 z-10 bg-secondary/90 px-7 pb-4 pt-2 backdrop-blur-sm">
				<div className="mx-auto w-full max-w-[900px]">
					<WorkbenchComposer />
				</div>
			</div>
			{editing ? <WorkbenchCardDialog project={editing} onClose={() => setEditing(null)} /> : null}
		</div>
	);
}

function Board({
	body,
	onOpenInbox,
	onOpen,
	onEdit,
	onOpenAutomations,
}: {
	body: WorkbenchBoard;
	onOpenInbox: () => void;
	onOpen: (sessionId: string | null) => void;
	onEdit: (project: WorkbenchProject) => void;
	onOpenAutomations: () => void;
}) {
	const next = nextAutomation(body);
	return (
		<>
			{body.focus ? (
				<FocusCard focus={body.focus} onOpenInbox={onOpenInbox} onOpen={onOpen} />
			) : (
				<Quiet />
			)}

			<div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
				<MiniStat
					label="运行中"
					value={String(body.counts.running)}
					note={body.focus?.kind === "run" ? `${body.focus.projectName} 在跑` : "没有在跑的会话"}
				/>
				<MiniStat
					label="等你答复"
					value={String(body.counts.waiting)}
					note="审批与提问在同一个队列"
					hot={body.counts.waiting > 0}
				/>
				<MiniStat
					label="下一次定时"
					value={next ? clock(next.nextRunAt ?? 0) : "—"}
					note={next?.name ?? "还没有定时任务"}
				/>
			</div>

			<div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
				<Panel title="项目" count={`${body.counts.projects} 个`} hint="全部">
					{body.projects.length === 0 ? (
						<Empty>还没有项目。在侧栏里加一个目录，它就会出现在这里。</Empty>
					) : (
						body.projects.map((project) => (
							<ProjectRow key={project.path} project={project} onOpen={onOpen} onEdit={onEdit} />
						))
					)}
				</Panel>
				<Panel title="定时任务" count={`${body.counts.automations} 个`} hint="全部" onOpen={onOpenAutomations}>
					{body.automations.length === 0 ? (
						<Empty>还没有定时任务。自动化里建一个，这里会显示下一次什么时候跑。</Empty>
					) : (
						body.automations.map((automation) => (
							<TaskRow key={automation.id} automation={automation} onOpen={onOpenAutomations} />
						))
					)}
				</Panel>
			</div>
		</>
	);
}

/** The one run that needs a person, or the one that is going. */
function FocusCard({
	focus,
	onOpenInbox,
	onOpen,
}: {
	focus: WorkbenchFocus;
	onOpenInbox: () => void;
	onOpen: (sessionId: string) => void;
}) {
	const isApproval = focus.kind === "approval";
	return (
		<div className="flex items-center gap-5 overflow-hidden rounded-[18px] bg-[linear-gradient(158deg,#1c1c1e,#2c2c2e_62%,#3a3a3c)] px-5 py-4 text-[#f5f5f7] shadow-[0_0_0_0.5px_rgb(0_0_0/0.2),0_12px_32px_-18px_rgb(0_0_0/0.5)]">
			<div className="min-w-0 flex-1">
				<span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#7ab8ff]">
					<span className="size-1.5 rounded-full bg-[#0a84ff] shadow-[0_0_0_3px_rgb(10_132_255/0.22)]" />
					{isApproval ? "等你批准" : "正在运行"}
				</span>
				<h2 className="mt-2 truncate text-[22px] font-semibold tracking-[-0.026em]">
					{focus.projectName} · {focus.sessionTitle}
				</h2>
				<p className="mt-1 text-[12px] leading-[18px] text-[#f5f5f7]/70">
					{isApproval ? (
						<>
							{focus.toolName}
							{focus.argsText ? ` ${focus.argsText}` : ""} · 超时就按拒绝处理
						</>
					) : (
						(focus.step ?? "正在运行，还没有任务契约。")
					)}
				</p>
				<button
					type="button"
					onClick={() => (isApproval ? onOpenInbox() : onOpen(focus.sessionId))}
					className="mt-3 inline-flex h-7 items-center rounded-full bg-primary px-3.5 text-[12px] font-medium text-primary-foreground transition-[filter] duration-150 hover:brightness-110"
				>
					{isApproval ? "处理这条审批" : "打开会话"}
				</button>
			</div>
			{isApproval ? <FocusRing createdAt={focus.createdAt} deadlineAt={focus.deadlineAt} /> : null}
		</div>
	);
}

/** What is left of the approval window, drawn as an arc and the same number. */
function FocusRing({ createdAt, deadlineAt }: { createdAt: number; deadlineAt: number }) {
	const now = useTick(1000);
	const total = Math.max(1, deadlineAt - createdAt);
	const share = Math.min(1, Math.max(0, (deadlineAt - now) / total));
	const radius = 40;
	const circumference = 2 * Math.PI * radius;
	return (
		<div className="relative size-[92px] shrink-0">
			<svg viewBox="0 0 92 92" className="size-[92px] -rotate-90" aria-hidden="true">
				<circle cx="46" cy="46" r={radius} fill="none" stroke="rgb(255 255 255 / 0.14)" strokeWidth="5" />
				<circle
					cx="46"
					cy="46"
					r={radius}
					fill="none"
					stroke="#0a84ff"
					strokeWidth="5"
					strokeLinecap="round"
					strokeDasharray={circumference}
					strokeDashoffset={circumference * (1 - share)}
				/>
			</svg>
			<div className="absolute inset-0 flex flex-col items-center justify-center">
				<b className="text-[19px] font-semibold tabular-nums tracking-[-0.02em]">{remainingText(deadlineAt, now)}</b>
				<span className="mt-px text-[9.5px] text-[#f5f5f7]/55">剩余</span>
			</div>
		</div>
	);
}

/** Nothing waits and nothing runs: the page says so instead of showing a stale card. */
function Quiet() {
	return (
		<div className={cn(CARD, "flex items-center gap-4 px-5 py-5")}>
			<span className="grid size-9 shrink-0 place-items-center rounded-full bg-success-text/12 text-success-text">
				<span className="size-2 rounded-full bg-current" />
			</span>
			<div className="min-w-0">
				<div className="text-[13.5px] font-semibold">现在没有等你的，也没有在跑的。</div>
				<div className="mt-0.5 text-[11.5px] text-muted-foreground">
					打开一个会话，或者直接在下面说要做什么。
				</div>
			</div>
		</div>
	);
}

function MiniStat({ label, value, note, hot }: { label: string; value: string; note: string; hot?: boolean }) {
	return (
		<div className={cn(CARD, "min-w-0 px-3.5 py-2.5")}>
			<div className="truncate text-[11px] font-medium text-muted-foreground">{label}</div>
			<div
				className={cn(
					"mt-0.5 text-[19px] font-semibold leading-6 tabular-nums tracking-[-0.028em]",
					hot && "text-destructive-text",
				)}
			>
				{value}
			</div>
			<div className="mt-0.5 truncate text-[11px] text-muted-foreground">{note}</div>
		</div>
	);
}

function Panel({
	title,
	count,
	hint,
	onOpen,
	children,
}: {
	title: string;
	count: string;
	hint: string;
	onOpen?: () => void;
	children: React.ReactNode;
}) {
	return (
		<section className={cn(CARD, "min-w-0 overflow-hidden")}>
			<header className="flex items-baseline gap-1.5 px-4 pb-2 pt-3">
				<b className="text-[12.5px] font-semibold">{title}</b>
				<span className="text-[11px] tabular-nums text-muted-foreground">{count}</span>
				{onOpen ? (
					<button
						type="button"
						onClick={onOpen}
						className="ml-auto text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
					>
						{hint}
					</button>
				) : (
					<span className="ml-auto text-[11.5px] text-muted-foreground">{hint}</span>
				)}
			</header>
			{children}
		</section>
	);
}

function ProjectRow({
	project,
	onOpen,
	onEdit,
}: {
	project: WorkbenchProject;
	onOpen: (sessionId: string | null) => void;
	onEdit: (project: WorkbenchProject) => void;
}) {
	const sessionId = project.task?.sessionId ?? project.lastSession?.id ?? null;
	// The card is the person's sentence; inferred facts only fill the gaps.
	const detail =
		project.card?.nextStep ||
		project.card?.stage ||
		project.task?.blocker ||
		project.task?.nextAction ||
		project.task?.currentStep ||
		(project.lastSession
			? `${project.sessionCount} 个会话 · ${since(project.lastActiveAt)}`
			: "还没有会话");
	return (
		<div className="group relative shadow-[inset_0_0.5px_0_var(--border)]">
		<button
			type="button"
			onClick={() => onOpen(sessionId)}
			disabled={sessionId === null}
			title={project.lastSession?.title}
			className="block w-full px-4 py-2 pr-10 text-left transition-colors hover:bg-selected-hover disabled:hover:bg-transparent"
		>
			<div className="flex items-center gap-2">
				<span className="min-w-0 flex-1 truncate text-[12px] font-medium">{project.name}</span>
				<span
					className={cn(
						"inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[10px] font-medium",
						STATE[project.state],
					)}
				>
					<span className="size-1 rounded-full bg-current" />
					{project.state === "idle" ? idleLabel(project.lastActiveAt) : STATE_LABEL[project.state]}
				</span>
			</div>
			<div className="mt-0.5 flex items-center gap-2 text-[11.5px] text-muted-foreground">
				<span className="min-w-0 flex-1 truncate">{detail}</span>
				{project.task ? (
					<span className="shrink-0 tabular-nums">
						{project.task.stepsDone}/{project.task.stepsTotal}
					</span>
				) : null}
			</div>
		</button>
		<button
			type="button"
			onClick={() => onEdit(project)}
			aria-label={`编辑 ${project.name} 的项目卡`}
			className="absolute right-2 top-1.5 grid size-6 place-items-center rounded-[6px] text-muted-foreground opacity-0 transition-opacity hover:bg-secondary hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
		>
			<PencilLine className="size-3.5" />
		</button>
		</div>
	);
}

function TaskRow({
	automation,
	onOpen,
}: {
	automation: WorkbenchBoard["automations"][number];
	onOpen: () => void;
}) {
	const last = automation.lastStatus;
	return (
		<button
			type="button"
			onClick={onOpen}
			className="flex w-full items-center gap-2.5 px-4 py-2 text-left shadow-[inset_0_0.5px_0_var(--border)] transition-colors hover:bg-selected-hover"
		>
			<span className="w-[42px] shrink-0 text-[12.5px] font-medium tabular-nums">
				{automation.nextRunAt ? clock(automation.nextRunAt) : "—"}
			</span>
			<span className="min-w-0 flex-1">
				<span className="block truncate text-[12px] font-medium leading-4">{automation.name}</span>
				<span className="block truncate text-[10.5px] leading-[15px] text-muted-foreground">{automation.cadence}</span>
			</span>
			<span
				className={cn(
					"flex shrink-0 items-center gap-1 text-[10.5px]",
					last === "ok" || last === "attention" ? "text-success-text" : "text-muted-foreground",
				)}
			>
				<span
					className={cn(
						"size-1 rounded-full",
						last === "failed" ? "bg-destructive" : last === "attention" ? "bg-warning-text" : last === "ok" ? "bg-success-text" : "bg-muted-foreground/60",
					)}
				/>
				{lastText(last)}
			</span>
		</button>
	);
}

function Empty({ children }: { children: React.ReactNode }) {
	return <div className="px-4 pb-4 pt-1 text-[11.5px] leading-[18px] text-muted-foreground">{children}</div>;
}

function Skeleton({ error }: { error: string | null }) {
	if (error) {
		return (
			<div className={cn(CARD, "px-5 py-6")}>
				<div className="text-[13px] font-semibold">{error}</div>
				<div className="mt-1 text-[11.5px] text-muted-foreground">工作台会在下一次事件时自动重试。</div>
			</div>
		);
	}
	return (
		<div className="flex flex-col gap-3">
			<div className="h-[132px] rounded-[18px] bg-secondary" />
			<div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
				<div className="h-[68px] rounded-[16px] bg-secondary" />
				<div className="h-[68px] rounded-[16px] bg-secondary" />
				<div className="h-[68px] rounded-[16px] bg-secondary" />
			</div>
			<div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
				<div className="h-[160px] rounded-[16px] bg-secondary" />
				<div className="h-[160px] rounded-[16px] bg-secondary" />
			</div>
		</div>
	);
}

function today(): string {
	return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "short" }).format(new Date());
}

function greeting(): string {
	const hour = new Date().getHours();
	if (hour < 6) return "夜里好";
	if (hour < 12) return "早上好";
	if (hour < 14) return "中午好";
	if (hour < 19) return "下午好";
	return "晚上好";
}

function clock(at: number): string {
	return new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(at));
}

function since(at: number): string {
	const minutes = Math.floor((Date.now() - at) / 60_000);
	if (minutes < 1) return "刚刚";
	if (minutes < 60) return `${minutes} 分钟前`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours} 小时前`;
	return `${Math.floor(hours / 24)} 天前`;
}

function idleLabel(lastActiveAt: number): string {
	const days = Math.floor((Date.now() - lastActiveAt) / 86_400_000);
	return days <= 0 ? "无任务" : `${days} 天未动`;
}

function nextAutomation(board: WorkbenchBoard): WorkbenchBoard["automations"][number] | undefined {
	return board.automations
		.filter((automation) => automation.enabled && automation.nextRunAt !== null)
		.sort((left, right) => (left.nextRunAt ?? 0) - (right.nextRunAt ?? 0))[0];
}

function lastText(status: WorkbenchBoard["automations"][number]["lastStatus"]): string {
	switch (status) {
		case "ok":
			return "正常";
		case "attention":
			return "需处理";
		case "failed":
			return "失败";
		case "aborted":
			return "已停止";
		case "skipped":
			return "已跳过";
		case "running":
			return "运行中";
		case "queued":
			return "排队中";
		case null:
			return "未运行";
	}
}

/**
 * The one input on the page: a question, not a document. Until the workbench has
 * a session of its own, Enter hands the text to the conversation composer and
 * leaves this view — better than an input that accepts a question and drops it.
 */
function WorkbenchComposer() {
	const [value, setValue] = useState("");
	const input = useRef<HTMLInputElement>(null);
	const draft = useStore((state) => state.draft);
	const setDraft = useStore((state) => state.setDraft);
	const setView = useStore((state) => state.setView);

	// Cmd/Ctrl+K focuses it from anywhere on the page, as the hint promises.
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent): void => {
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
				event.preventDefault();
				input.current?.focus();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);

	const send = (): void => {
		const text = value.trim();
		if (text.length === 0) return;
		// The conversation composer keeps whatever was already typed there.
		setDraft(draft.trim().length > 0 ? `${draft.trimEnd()}\n${text}` : text);
		setValue("");
		setView("thread");
	};

	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				send();
			}}
			className="flex items-center gap-2.5 rounded-full bg-surface py-1.5 pl-4 pr-1.5 shadow-[0_0_0_0.5px_rgb(0_0_0/0.05),0_1px_2px_rgb(0_0_0/0.04),0_10px_28px_-18px_rgb(0_0_0/0.24)]"
		>
			<input
				ref={input}
				value={value}
				onChange={(event) => setValue(event.target.value)}
				aria-label="问工作台"
				placeholder="问工作台，或者直接说要做什么"
				className="min-w-0 flex-1 bg-transparent py-1 text-[12.5px] outline-none placeholder:text-muted-foreground/70"
			/>
			<span className="shrink-0 text-[10.5px] text-muted-foreground/70">⌘K</span>
			<button
				type="submit"
				disabled={value.trim().length === 0}
				aria-label="发送"
				className="grid size-7 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition-opacity duration-150 disabled:opacity-40"
			>
				<ArrowUp className="size-3.5" />
			</button>
		</form>
	);
}
