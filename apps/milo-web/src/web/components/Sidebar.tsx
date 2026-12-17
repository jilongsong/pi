// The left rail: brand, the primary actions, every project with its sessions,
// and the settings footer. Groups are collapsible and their expansion survives
// reloads; the header search filters across all projects at once.
import { LayoutDashboard, LibraryBig, Plus, Search, Settings, Workflow, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { SessionSummary } from "../../contract/api.ts";
import { useSessionActions } from "../lib/useSessionActions.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { Bot } from "./Bot.tsx";
import { ProjectGroup } from "./ProjectGroup.tsx";

const COLLAPSED_KEY = "milo.projects.collapsed";

function readCollapsed(): Set<string> {
	try {
		const parsed: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
		return new Set(Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : []);
	} catch {
		return new Set();
	}
}

/** One row of the top menu: icon, label, and an optional status hint on the right. */
function MenuRow({
	icon: Icon,
	label,
	hint,
	disabled,
	iconClassName,
	onClick,
	active = false,
}: {
	icon: typeof Plus;
	label: string;
	hint?: string;
	disabled?: boolean;
	iconClassName?: string;
	onClick?: () => void;
	/** Marks the row that owns the island right now, so a switch reads as a place. */
	active?: boolean;
}) {
	return (
		<button
			type="button"
			aria-label={label}
			aria-current={active ? "page" : undefined}
			disabled={disabled}
			onClick={onClick}
			className={cn(
				"group flex h-9 w-full items-center gap-2.5 rounded-[8px] px-2 text-left text-[13px] transition-colors duration-150 disabled:opacity-50",
				active ? "bg-selected text-foreground" : "text-foreground/80 hover:bg-selected-hover hover:text-foreground",
			)}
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
	view,
	onOpenSettings,
	onOpenWorkbench,
	onOpenAutomations,
	onOpenLibrary,
}: {
	open: boolean;
	view: "thread" | "workbench" | "automations" | "library";
	onOpenSettings: () => void;
	onOpenWorkbench: () => void;
	onOpenAutomations: () => void;
	onOpenLibrary: () => void;
}) {
	const sessions = useStore((state) => state.sessions);
	const projects = useStore((state) => state.projects);
	const defaultPath = useStore((state) => state.defaultPath);
	const sessionId = useStore((state) => state.sessionId);
	const { busy, create, open: switchTo } = useSessionActions();
	const setView = useStore((state) => state.setView);
	const [collapsed, setCollapsed] = useState<Set<string>>(readCollapsed);
	const [searchOpen, setSearchOpen] = useState(false);
	const [query, setQuery] = useState("");

	const groups = useMemo(() => {
		const byProject = new Map<string, SessionSummary[]>();
		for (const session of sessions) {
			const list = byProject.get(session.projectPath);
			if (list) list.push(session);
			else byProject.set(session.projectPath, [session]);
		}
		return projects.map((project) => ({ project, sessions: byProject.get(project.path) ?? [] }));
	}, [projects, sessions]);

	const needle = query.trim().toLowerCase();
	const visible = needle
		? groups
				.map((group) => ({
					...group,
					sessions: group.sessions.filter((session) => session.title.toLowerCase().includes(needle)),
				}))
				.filter((group) => group.sessions.length > 0)
		: groups;

	const toggleProject = (path: string): void => {
		setCollapsed((current) => {
			const next = new Set(current);
			if (next.has(path)) next.delete(path);
			else next.add(path);
			try {
				localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
			} catch {
				// A full quota only loses the expansion preference.
			}
			return next;
		});
	};

	/** Creating into a collapsed group would hide the new row; open it first. */
	const createIn = (path?: string): void => {
		const target = path ?? defaultPath;
		if (target && collapsed.has(target)) toggleProject(target);
		void create(path);
	};

	return (
		<aside
			className={cn(
				"relative z-20 shrink-0 overflow-hidden transition-[width] duration-300 ease-spring",
				open ? "w-[288px]" : "w-0",
			)}
		>
			<div className="flex h-full w-[288px] flex-col">
				<div className="app-drag window-traffic-inset flex h-[56px] shrink-0 items-center gap-2.5 px-4">
					<Bot variant="headphones" className="size-[26px] shrink-0 text-foreground" />
					<span className="text-[14px] font-semibold tracking-[-0.01em]">Milo</span>
					<span className="flex-1" />
					<button
						type="button"
						aria-label={searchOpen ? "关闭搜索" : "搜索会话"}
						title={searchOpen ? "关闭搜索" : "搜索会话"}
						aria-pressed={searchOpen}
						onClick={() => {
							setSearchOpen((value) => !value);
							if (searchOpen) setQuery("");
						}}
						className="grid size-7 shrink-0 place-items-center rounded-[8px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
					>
						{searchOpen ? <X className="size-4" /> : <Search className="size-4" />}
					</button>
				</div>

				{searchOpen ? (
					<div className="animate-panel-in shrink-0 px-2 pb-1">
						<div className="flex h-8 items-center gap-1.5 rounded-[8px] bg-black/[0.045] px-2 dark:bg-white/[0.06]">
							<Search className="size-3.5 shrink-0 text-muted-foreground/70" />
							<input
								autoFocus
								value={query}
								onChange={(event) => setQuery(event.target.value)}
								onKeyDown={(event) => {
									if (event.key === "Escape") {
										setQuery("");
										setSearchOpen(false);
									}
								}}
								aria-label="搜索所有项目的会话"
								placeholder="搜索所有项目的会话"
								className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-muted-foreground/55"
							/>
						</div>
					</div>
				) : null}

				<div className="px-2 pt-0.5">
					<MenuRow
						icon={Plus}
						label="新建任务"
						disabled={busy}
						iconClassName="transition-transform duration-300 ease-spring group-hover:rotate-90"
						onClick={() => createIn()}
					/>
					<MenuRow
						icon={LayoutDashboard}
						label="工作台"
						active={view === "workbench"}
						onClick={onOpenWorkbench}
					/>
					<MenuRow
						icon={Workflow}
						label="自动化任务"
						active={view === "automations"}
						onClick={onOpenAutomations}
					/>
					<MenuRow
						icon={LibraryBig}
						label="能力库"
						active={view === "library"}
						onClick={onOpenLibrary}
					/>
				</div>

				<nav className="mt-2 min-h-0 flex-1 overflow-y-auto px-2 pb-2">
					{visible.length === 0 ? (
						<div className="px-2 pb-3 pt-6 text-center text-[12px] leading-5 text-muted-foreground/70">
							{needle ? "没有匹配的会话。" : "还没有会话。"}
						</div>
					) : (
						<div className="flex flex-col gap-0.5">
							{visible.map((group) => (
								<ProjectGroup
									key={group.project.path}
									project={group.project}
									sessions={group.sessions}
									activeId={sessionId}
									busy={busy}
									collapsed={needle.length === 0 && collapsed.has(group.project.path)}
									onToggle={() => toggleProject(group.project.path)}
									onCreate={() => createIn(group.project.path)}
									onOpen={(id) => {
										// Clicking a session is a way out of any other view, even
										// when that session is already the page's current one.
										setView("thread");
										if (id !== sessionId) void switchTo(id);
									}}
								/>
							))}
						</div>
					)}

				</nav>

				<div className="shrink-0 border-t border-border/60 p-2">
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
