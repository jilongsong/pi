// The right workbench: session history is the first tab, not the panel's whole
// identity. Every tab shares one width; the left edge drags it and the chat
// keeps a minimum width. The tab strip is the panel's header; the title bar owns
// the collapse toggle.
import { Boxes, History, ListChecks, MessageSquare, Search, X, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import type { SessionSummary } from "../../contract/api.ts";
import { formatRelativeTime, truncate } from "../lib/session.ts";
import { useSessionActions } from "../lib/useSessionActions.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { SessionMenu } from "./SessionMenu.tsx";
import { WorkspaceSection } from "./WorkspaceSection.tsx";

const DAY = 86_400_000;

type PanelTab = "sessions" | "artifacts" | "tasks";

const MIN_WIDTH = 320;
const DEFAULT_WIDTH = 420;
const MIN_CHAT_WIDTH = 380;
const SIDEBAR_WIDTH = 244;

const TABS: { id: PanelTab; label: string; icon: LucideIcon }[] = [
	{ id: "sessions", label: "会话历史", icon: History },
	{ id: "artifacts", label: "产物", icon: Boxes },
	{ id: "tasks", label: "任务", icon: ListChecks },
];

type SessionGroup = { key: string; label: string; sessions: SessionSummary[] };

/** The widest the panel can get while the chat keeps its floor. */
function maxWidth(viewport: number): number {
	return Math.max(MIN_WIDTH, viewport - SIDEBAR_WIDTH - MIN_CHAT_WIDTH);
}

function clampWidth(width: number, viewport: number): number {
	return Math.min(Math.max(width, MIN_WIDTH), maxWidth(viewport));
}

/** Today starts at local midnight, so a session from 00:10 is not "yesterday". */
function groupSessions(sessions: SessionSummary[]): SessionGroup[] {
	const startOfToday = new Date();
	startOfToday.setHours(0, 0, 0, 0);
	const today = startOfToday.getTime();
	const groups: SessionGroup[] = [
		{ key: "today", label: "今天", sessions: [] },
		{ key: "yesterday", label: "昨天", sessions: [] },
		{ key: "earlier", label: "更早", sessions: [] },
	];
	for (const session of sessions) {
		const index = session.updatedAt >= today ? 0 : session.updatedAt >= today - DAY ? 1 : 2;
		groups[index]?.sessions.push(session);
	}
	return groups.filter((group) => group.sessions.length > 0);
}

function SessionRow({
	session,
	active,
	busy,
	onOpen,
}: {
	session: SessionSummary;
	active: boolean;
	busy: boolean;
	onOpen: () => void;
}) {
	return (
		<div className="group/session relative">
			<button
				type="button"
				disabled={busy || active}
				title={session.title}
				onClick={onOpen}
				className={cn(
					"group flex w-full flex-col gap-[3px] rounded-[9px] px-2.5 py-2 pr-9 text-left",
					"transition-all duration-200 ease-apple disabled:cursor-default",
					active
						? "bg-white text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.05)] dark:bg-white/[0.12] dark:shadow-none"
						: "text-muted-foreground hover:bg-white/60 hover:text-foreground dark:hover:bg-white/[0.06]",
				)}
			>
				<span className="flex min-w-0 items-center gap-1.5">
					{session.running ? (
						<span className="relative flex size-1.5 shrink-0">
							<span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-70" />
							<span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
						</span>
					) : (
						<span
							className={cn(
								"size-1.5 shrink-0 rounded-full transition-colors duration-200",
								active ? "bg-primary" : "bg-transparent group-hover:bg-foreground/20",
							)}
						/>
					)}
					<span
						className={cn(
							"truncate text-[12.5px] leading-[18px]",
							active ? "font-medium text-foreground" : "text-foreground/80 group-hover:text-foreground",
						)}
					>
						{truncate(session.title, 34)}
					</span>
				</span>
				<span className="pl-3 text-[10.5px] leading-4 text-muted-foreground/80">
					{session.messageCount} 条 · {formatRelativeTime(session.updatedAt)}
				</span>
			</button>
			<SessionMenu session={session} className="absolute right-1.5 top-2" />
		</div>
	);
}

function EmptyState({
	icon: Icon,
	title,
	description,
	hint,
}: {
	icon: LucideIcon;
	title: string;
	description: string;
	hint?: string;
}) {
	return (
		<div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-8 pb-10 text-center">
			<span className="grid size-11 place-items-center rounded-[14px] bg-white/80 text-muted-foreground shadow-[0_1px_2px_rgba(0,0,0,0.05)] dark:bg-white/[0.06] dark:shadow-none">
				<Icon className="size-5" />
			</span>
			<div>
				<p className="text-[12.5px] font-medium leading-5">{title}</p>
				<p className="mt-1 text-[11px] leading-[17px] text-muted-foreground">{description}</p>
			</div>
			{hint ? (
				<span className="rounded-full bg-white/60 px-2 py-0.5 text-[10px] text-muted-foreground/70 dark:bg-white/[0.06]">
					{hint}
				</span>
			) : null}
		</div>
	);
}

function SessionsTab() {
	const sessions = useStore((state) => state.sessions);
	const sessionId = useStore((state) => state.sessionId);
	const { busy, open: switchTo } = useSessionActions();
	const [query, setQuery] = useState("");

	const visible = useMemo(() => {
		const needle = query.trim().toLowerCase();
		if (needle.length === 0) return sessions;
		return sessions.filter((session) => session.title.toLowerCase().includes(needle));
	}, [sessions, query]);

	const groups = useMemo(() => groupSessions(visible), [visible]);

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<WorkspaceSection />
			<div className="relative shrink-0 px-1.5 pb-1.5">
				<Search className="pointer-events-none absolute left-3.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/70" />
				<input
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					placeholder="搜索会话"
					aria-label="搜索会话"
					className="h-8 w-full rounded-[9px] bg-white/70 pl-8 pr-8 text-[12px] leading-4 outline-none transition-shadow duration-200 placeholder:text-muted-foreground/60 focus:bg-white focus:shadow-[0_0_0_3px_rgba(0,113,227,0.12)] dark:bg-white/[0.06] dark:focus:bg-white/[0.09]"
				/>
				{query.length > 0 ? (
					<button
						type="button"
						onClick={() => setQuery("")}
						aria-label="清除搜索"
						className="absolute right-3 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/10"
					>
						<X className="size-3" />
					</button>
				) : null}
			</div>

			<div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
				{groups.length === 0 ? (
					<EmptyState
						icon={query.length > 0 ? Search : MessageSquare}
						title={query.length > 0 ? "没有匹配的会话" : "还没有会话"}
						description={query.length > 0 ? "换个关键词再试试。" : "在左侧新建任务开始，历史会显示在这里。"}
					/>
				) : (
					<div className="animate-panel-in">
						{groups.map((group) => (
							<div key={group.key}>
								<div className="flex items-center gap-1.5 px-2.5 pb-1 pt-2.5">
									<span className="text-[10px] font-medium leading-4 tracking-[0.12em] text-muted-foreground/60">
										{group.label}
									</span>
									<span className="text-[10px] leading-4 text-muted-foreground/45">
										{group.sessions.length}
									</span>
								</div>
								<div className="flex flex-col gap-0.5">
									{group.sessions.map((session) => (
										<SessionRow
											key={session.id}
											session={session}
											active={session.id === sessionId}
											busy={busy}
											onOpen={() => {
												if (session.id !== sessionId) void switchTo(session.id);
											}}
										/>
									))}
								</div>
							</div>
						))}
					</div>
				)}
			</div>
		</div>
	);
}

function TabStrip({ active, onChange }: { active: PanelTab; onChange: (tab: PanelTab) => void }) {
	return (
		<div
			role="tablist"
			aria-label="右侧面板"
			className="flex h-9 w-full max-w-[420px] items-center gap-1 rounded-[9px] bg-white/55 p-[3px] dark:bg-white/[0.05]"
		>
			{TABS.map(({ id, label, icon: Icon }) => {
				const selected = id === active;
				return (
					<button
						key={id}
						type="button"
						role="tab"
						id={`panel-tab-${id}`}
						aria-controls={`panel-body-${id}`}
						onClick={() => onChange(id)}
						aria-selected={selected}
						className={cn(
							"flex h-[27px] flex-1 items-center justify-center gap-1.5 rounded-[9px]",
							"text-[11.5px] leading-4 transition-all duration-200 ease-apple",
							selected
								? "bg-white font-medium text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.05)] dark:bg-white/[0.12] dark:shadow-none"
								: "text-muted-foreground hover:bg-white/60 hover:text-foreground dark:hover:bg-white/[0.06]",
						)}
					>
						<Icon className="size-3.5 shrink-0" />
						<span className="truncate">{label}</span>
					</button>
				);
			})}
		</div>
	);
}

export function WorkbenchPanel({ open }: { open: boolean }) {
	const [tab, setTab] = useState<PanelTab>("sessions");
	const [viewport, setViewport] = useState(() => window.innerWidth);
	const [width, setWidth] = useState(() => clampWidth(DEFAULT_WIDTH, window.innerWidth));
	const [dragging, setDragging] = useState(false);
	const drag = useRef<{ startX: number; startWidth: number } | null>(null);

	useEffect(() => {
		const onResize = () => setViewport(window.innerWidth);
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);

	const panelWidth = clampWidth(width, viewport);

	useEffect(() => {
		if (!dragging) return;
		const onMove = (event: PointerEvent) => {
			const start = drag.current;
			if (!start) return;
			setWidth(clampWidth(start.startWidth + start.startX - event.clientX, window.innerWidth));
		};
		const stop = () => {
			drag.current = null;
			setDragging(false);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", stop);
		window.addEventListener("pointercancel", stop);
		document.body.style.userSelect = "none";
		document.body.style.cursor = "col-resize";
		return () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", stop);
			window.removeEventListener("pointercancel", stop);
			document.body.style.userSelect = "";
			document.body.style.cursor = "";
		};
	}, [dragging]);

	const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
		event.preventDefault();
		drag.current = { startX: event.clientX, startWidth: panelWidth };
		setDragging(true);
	};

	const resetWidth = () => setWidth(clampWidth(DEFAULT_WIDTH, viewport));

	const nudge = (delta: number) => {
		setWidth(clampWidth(panelWidth + delta, window.innerWidth));
	};

	const onHandleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
		event.preventDefault();
		nudge(event.key === "ArrowLeft" ? 24 : -24);
	};

	return (
		<aside
			style={{ width: open ? panelWidth : 0 }}
			className={cn("relative shrink-0 overflow-hidden", dragging ? "" : "transition-[width] duration-300 ease-apple")}
		>
			<div
				role="separator"
				aria-orientation="vertical"
				aria-label="调整面板宽度"
				aria-valuenow={panelWidth}
				aria-valuemin={MIN_WIDTH}
				aria-valuemax={maxWidth(viewport)}
				tabIndex={0}
				title="拖动调整宽度 · 双击复位"
				onPointerDown={startDrag}
				onDoubleClick={resetWidth}
				onKeyDown={onHandleKeyDown}
				className={cn(
					"group absolute left-0 top-0 z-20 flex h-full w-2 cursor-col-resize touch-none items-center justify-center outline-none",
					open ? "" : "hidden",
				)}
			>
				<span
					className={cn(
						"h-8 w-[3px] rounded-full transition-colors duration-200",
						dragging
							? "bg-primary/60"
							: "bg-transparent group-hover:bg-foreground/20 group-focus-visible:bg-primary/50",
					)}
				/>
			</div>

			<div
				style={{ width: panelWidth }}
				className={cn(
					"flex h-full flex-col py-2 pl-2 pr-2 transition-opacity duration-200",
					open ? "opacity-100" : "pointer-events-none opacity-0",
				)}
			>
				<div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[18px] bg-black/[0.035] dark:bg-white/[0.045]">
					<div className="flex h-11 shrink-0 items-center px-2">
						<TabStrip active={tab} onChange={setTab} />
					</div>

					<div
						role="tabpanel"
						id="panel-body-sessions"
						aria-labelledby="panel-tab-sessions"
						className={cn("min-h-0 flex-1 flex-col", tab === "sessions" ? "flex" : "hidden")}
					>
						<SessionsTab />
					</div>
					<div
						role="tabpanel"
						id="panel-body-artifacts"
						aria-labelledby="panel-tab-artifacts"
						className={cn("min-h-0 flex-1 flex-col", tab === "artifacts" ? "flex" : "hidden")}
					>
						<EmptyState
							icon={Boxes}
							title="还没有产物"
							description="Agent 生成的文件、报告和图例会集中在这里。"
							hint="即将支持"
						/>
					</div>
					<div
						role="tabpanel"
						id="panel-body-tasks"
						aria-labelledby="panel-tab-tasks"
						className={cn("min-h-0 flex-1 flex-col", tab === "tasks" ? "flex" : "hidden")}
					>
						<EmptyState
							icon={ListChecks}
							title="还没有任务"
							description="自动化任务与后台运行会集中在这里。"
							hint="即将支持"
						/>
					</div>
				</div>
			</div>
		</aside>
	);
}
