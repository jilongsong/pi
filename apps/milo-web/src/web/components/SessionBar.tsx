// The content island's toolbar: new session and the sidebar toggle on the left,
// then the session title with its actions; the right edge owns the utility panel
// toggle (and settings while the rail is hidden). No bottom border; the island
// itself is the surface, so a rule here would only add noise.
import { BrowserToggleButton } from "agent-browser/ui";
import { ChevronLeft, PanelLeft, PanelLeftClose, Plus, Settings } from "lucide-react";
import type { SessionSummary } from "../../contract/api.ts";
import { firstUserText, truncate } from "../lib/session.ts";
import { useSessionActions } from "../lib/useSessionActions.ts";
import { useStore } from "../store.ts";
import { SessionMenu } from "./SessionMenu.tsx";

const ICON_BUTTON =
	"grid size-7 shrink-0 place-items-center rounded-[8px] text-muted-foreground " +
	"transition-colors duration-150 hover:bg-secondary hover:text-foreground";

export function SessionBar({
	railOpen,
	onToggleRail,
	onOpenSettings,
	title: override,
	onBack,
}: {
	railOpen: boolean;
	onToggleRail: () => void;
	onOpenSettings: () => void;
	/** Replaces the session title while a non-conversation view owns the island. */
	title?: string;
	/** Leaves that view; without it there is no way back but the rail. */
	onBack?: () => void;
}) {
	const messages = useStore((state) => state.messages);
	const sessionName = useStore((state) => state.sessionName);
	const sessionId = useStore((state) => state.sessionId);
	const cwd = useStore((state) => state.cwd);
	const sessions = useStore((state) => state.sessions);
	const isStreaming = useStore((state) => state.isStreaming);
	const persisted = useStore((state) => state.persisted);
	const { busy, create } = useSessionActions();

	const sessionTitle = truncate(sessionName?.trim() || firstUserText(messages) || "新会话", 32);
	const title = override ?? sessionTitle;
	const summary: SessionSummary = sessions.find((session) => session.id === sessionId) ?? {
		id: sessionId,
		title,
		cwd,
		projectPath: cwd,
		messageCount: messages.filter((message) => message.role !== "toolResult").length,
		createdAt: Date.now(),
		updatedAt: Date.now(),
		running: isStreaming,
		persisted,
	};

	return (
		<header
			className="app-drag flex h-[52px] shrink-0 items-center gap-1 pl-2 pr-2.5"
		>
			<button
				type="button"
				aria-label="新建会话"
				title="新建会话"
				disabled={busy}
				onClick={() => void create()}
				className={ICON_BUTTON}
			>
				<Plus className="size-4" />
			</button>

			<button
				type="button"
				aria-label={railOpen ? "收起侧栏" : "展开侧栏"}
				title={railOpen ? "收起侧栏" : "展开侧栏"}
				onClick={onToggleRail}
				className={ICON_BUTTON}
			>
				{railOpen ? <PanelLeftClose className="size-4" /> : <PanelLeft className="size-4" />}
			</button>

			{railOpen ? null : (
				<button
					type="button"
					aria-label="系统设置"
					title="系统设置"
					onClick={onOpenSettings}
					className={ICON_BUTTON}
				>
					<Settings className="size-4" />
				</button>
			)}

			<div className="ml-1.5 flex min-w-0 items-center gap-1">
				{onBack ? (
					<button
						type="button"
						aria-label="返回对话"
						title="返回对话"
						onClick={onBack}
						className={ICON_BUTTON}
					>
						<ChevronLeft className="size-4" />
					</button>
				) : null}
				<h1 className="min-w-0 truncate text-[13px] font-semibold leading-5 tracking-[-0.01em]">{title}</h1>
			</div>

			{override ? null : (
				<>
					<BrowserToggleButton />
					<SessionMenu session={summary} className="opacity-100" />
				</>
			)}

		</header>
	);
}
