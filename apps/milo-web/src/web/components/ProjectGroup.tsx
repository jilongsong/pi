// One project section of the all-projects rail: a collapsible header with its
// session count and run state, then the newest sessions. The header's + creates
// in this project without changing the default workspace.
import { ChevronDown, ChevronRight, FolderClosed, Plus } from "lucide-react";
import { useState } from "react";
import type { Project, SessionSummary } from "../../contract/api.ts";
import { cn } from "../lib/utils.ts";
import { ProjectMenu } from "./ProjectMenu.tsx";
import { SessionRow } from "./SessionRow.tsx";

/** A group this long is still scannable; beyond it the see-all row takes over. */
const PREVIEW_SESSIONS = 4;

export function ProjectGroup({
	project,
	sessions,
	activeId,
	busy,
	collapsed,
	onToggle,
	onCreate,
	onOpen,
}: {
	project: Project;
	sessions: SessionSummary[];
	activeId: string;
	busy: boolean;
	collapsed: boolean;
	onToggle: () => void;
	onCreate: () => void;
	onOpen: (id: string) => void;
}) {
	const [showAll, setShowAll] = useState(false);
	const running = sessions.filter((session) => session.running).length;
	const visible = showAll ? sessions : sessions.slice(0, PREVIEW_SESSIONS);
	const hidden = sessions.length - visible.length;

	return (
		<div className="group/project">
			<div className="flex h-[30px] items-center rounded-[7px] pr-1 transition-colors duration-150 hover:bg-selected-hover">
				<button
					type="button"
					onClick={onToggle}
					aria-expanded={!collapsed}
					title={project.path}
					className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pl-1.5 text-left"
				>
					{collapsed ? (
						<ChevronRight className="size-3 shrink-0 text-muted-foreground/55" />
					) : (
						<ChevronDown className="size-3 shrink-0 text-muted-foreground/55" />
					)}
					<FolderClosed className="size-3.5 shrink-0 text-muted-foreground" />
					<span className="min-w-0 truncate text-[12.5px] font-medium leading-5 text-foreground/85">
						{project.name}
					</span>
					{running > 0 ? (
						<span className="flex shrink-0 items-center gap-1 text-[10px] leading-4 text-emerald-600 dark:text-emerald-400">
							<span className="size-1.5 rounded-full bg-emerald-500" />
							{running}
						</span>
					) : null}
				</button>
				<button
					type="button"
					aria-label={`在 ${project.name} 新建会话`}
					title={`在 ${project.name} 新建会话`}
					disabled={busy}
					onClick={onCreate}
					className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 transition-[opacity,background-color,color] hover:bg-secondary hover:text-foreground focus-visible:opacity-100 group-hover/project:opacity-100 disabled:opacity-30"
				>
					<Plus className="size-3.5" />
				</button>
				<ProjectMenu project={project} onCreate={onCreate} />
			</div>

			{!collapsed ? (
				<div className="pl-2.5">
					{visible.map((session) => (
						<SessionRow
							key={session.id}
							session={session}
							active={session.id === activeId}
							busy={busy}
							onOpen={() => onOpen(session.id)}
						/>
					))}
					{hidden > 0 ? (
						<button
							type="button"
							onClick={() => setShowAll(true)}
							className="flex h-7 items-center px-2 text-[11.5px] text-muted-foreground/70 transition-colors hover:text-foreground"
						>
							查看全部 {sessions.length} 条
						</button>
					) : null}
					{sessions.length === 0 ? (
						<div className="px-2 pb-1 pt-0.5 text-[11.5px] leading-5 text-muted-foreground/55">
							还没有会话
						</div>
					) : null}
				</div>
			) : null}
		</div>
	);
}
