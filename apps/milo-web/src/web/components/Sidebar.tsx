// The left session rail: brand, the primary action, search, the session list,
// and the workspace/settings footer. It collapses to zero width; the toolbar's
// toggle owns that. Rows read as a macOS source list: small type, rounded
// selection, hairline-free — groups separate by spacing alone.
import { LibraryBig, Plus, Settings, Workflow } from "lucide-react";
import { useMemo } from "react";
import type { SessionSummary } from "../../contract/api.ts";
import { formatRelativeTime, truncate } from "../lib/session.ts";
import { useSessionActions } from "../lib/useSessionActions.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { Bot } from "./Bot.tsx";
import { SessionMenu } from "./SessionMenu.tsx";
import { WorkspaceSection } from "./WorkspaceSection.tsx";

const DAY = 86_400_000;

type SessionGroup = { key: string; label: string; sessions: SessionSummary[] };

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
					"flex h-[34px] w-full items-center gap-2 rounded-[8px] pl-2 pr-12 text-left",
					"transition-colors duration-150 disabled:cursor-default",
					active
						? "bg-selected text-foreground"
						: "text-foreground/75 hover:bg-selected-hover hover:text-foreground",
				)}
			>
				{session.running ? (
					<span className="relative flex size-1.5 shrink-0">
						<span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-70" />
						<span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
					</span>
				) : null}
				<span className="min-w-0 flex-1 truncate text-[13px] leading-[18px]">
					{truncate(session.title, 26)}
				</span>
			</button>
			<span
				className={cn(
					"pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10.5px] leading-4 tabular-nums text-muted-foreground/55",
					"transition-opacity duration-150 group-hover/session:opacity-0",
					session.running ? "opacity-0" : "opacity-100",
				)}
			>
				{formatRelativeTime(session.updatedAt)}
			</span>
			<SessionMenu session={session} className="absolute right-1.5 top-1/2 -translate-y-1/2" />
		</div>
	);
}

/** One row of the top menu: icon, label, and an optional status hint on the right. */
function MenuRow({
	icon: Icon,
	label,
	hint,
	disabled,
	iconClassName,
	onClick,
}: {
	icon: typeof Plus;
	label: string;
	hint?: string;
	disabled?: boolean;
	iconClassName?: string;
	onClick?: () => void;
}) {
	return (
		<button
			type="button"
			aria-label={label}
			disabled={disabled}
			onClick={onClick}
			className="group flex h-9 w-full items-center gap-2.5 rounded-[8px] px-2 text-left text-[13px] text-foreground/80 transition-colors duration-150 hover:bg-selected-hover hover:text-foreground disabled:opacity-50"
		>
			<Icon
				className={cn(
					"size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground",
					iconClassName,
				)}
			/>
			<span className="min-w-0 flex-1 truncate leading-5">{label}</span>
			{hint ? <span className="shrink-0 text-[10px] leading-4 text-muted-foreground/45">{hint}</span> : null}
		</button>
	);
}

export function Sidebar({
	open,
	onOpenSettings,
	onOpenAutomations,
}: {
	open: boolean;
	onOpenSettings: () => void;
	onOpenAutomations: () => void;
}) {
	const sessions = useStore((state) => state.sessions);
	const sessionId = useStore((state) => state.sessionId);
	const { busy, create, open: switchTo } = useSessionActions();

	const groups = useMemo(() => groupSessions(sessions), [sessions]);

	return (
		<aside
			className={cn(
				"relative z-20 shrink-0 overflow-hidden transition-[width] duration-300 ease-spring",
				open ? "w-[268px]" : "w-0",
			)}
		>
			<div className="flex h-full w-[268px] flex-col">
				<div className="app-drag window-traffic-inset flex h-[56px] shrink-0 items-center gap-2.5 px-4">
					<Bot variant="headphones" className="size-[26px] shrink-0 text-foreground" />
					<span className="text-[14px] font-semibold tracking-[-0.01em]">Milo</span>
				</div>

				<div className="px-2 pt-0.5">
					<MenuRow
						icon={Plus}
						label="新建任务"
						disabled={busy}
						iconClassName="transition-transform duration-300 ease-spring group-hover:rotate-90"
						onClick={() => void create()}
					/>
					<MenuRow icon={Workflow} label="自动化任务" onClick={onOpenAutomations} />
					<MenuRow icon={LibraryBig} label="能力库" hint="即将支持" />
				</div>

				<nav className="mt-2 min-h-0 flex-1 overflow-y-auto px-2 pb-2">
					{groups.length === 0 ? (
						<div className="px-2 pb-3 pt-6 text-center text-[12px] leading-5 text-muted-foreground/70">
							还没有会话。
						</div>
					) : (
						groups.map((group) => (
							<div key={group.key}>
								<div className="flex items-baseline gap-1.5 px-2 pb-1 pt-3">
									<span className="text-[10.5px] font-medium uppercase leading-4 tracking-[0.08em] text-muted-foreground/60">
										{group.label}
									</span>
									<span className="text-[10px] leading-4 text-muted-foreground/40">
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
						))
					)}
				</nav>

				<div className="shrink-0 border-t border-border/60 p-2">
					<WorkspaceSection />
					<button
						type="button"
						onClick={onOpenSettings}
						className={cn(
							"flex h-9 w-full items-center gap-2.5 rounded-[8px] px-2 text-[12.5px]",
							"text-muted-foreground transition-colors duration-150",
							"hover:bg-selected-hover hover:text-foreground",
						)}
					>
						<Settings className="size-4 shrink-0" />
						<span className="leading-5">系统设置</span>
					</button>
				</div>
			</div>
		</aside>
	);
}
