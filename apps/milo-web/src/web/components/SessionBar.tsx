// The conversation's title row: sidebar toggle, the session name, the folder,
// session actions, context usage, and the history toggle. It has no bottom
// border; the island itself is the surface, so a rule here would only add noise.
import {
	FolderClosed,
	PanelLeftClose,
	PanelLeftOpen,
	PanelRightClose,
	PanelRightOpen,
	Plus,
} from "lucide-react";
import type { SessionSummary } from "../../contract/api.ts";
import { baseName, firstUserText, truncate } from "../lib/session.ts";
import { useSessionActions } from "../lib/useSessionActions.ts";
import { useStore } from "../store.ts";
import { SessionMenu } from "./SessionMenu.tsx";

const ICON_BUTTON =
	"grid size-7 shrink-0 place-items-center rounded-[8px] text-muted-foreground " +
	"transition-colors duration-200 hover:bg-secondary hover:text-foreground";

export function SessionBar({
	railOpen,
	onToggleRail,
	panelOpen,
	onTogglePanel,
}: {
	railOpen: boolean;
	onToggleRail: () => void;
	panelOpen: boolean;
	onTogglePanel: () => void;
}) {
	const messages = useStore((state) => state.messages);
	const sessionName = useStore((state) => state.sessionName);
	const sessionId = useStore((state) => state.sessionId);
	const cwd = useStore((state) => state.cwd);
	const sessions = useStore((state) => state.sessions);
	const isStreaming = useStore((state) => state.isStreaming);
	const persisted = useStore((state) => state.persisted);
	const { busy, create } = useSessionActions();

	const title = truncate(sessionName?.trim() || firstUserText(messages) || "新会话", 32);
	const summary: SessionSummary = sessions.find((session) => session.id === sessionId) ?? {
		id: sessionId,
		title,
		cwd,
		messageCount: messages.filter((message) => message.role !== "toolResult").length,
		createdAt: Date.now(),
		updatedAt: Date.now(),
		running: isStreaming,
		persisted,
	};

	return (
		<header className="flex h-[52px] shrink-0 items-center gap-1.5 pl-2 pr-2.5">
			<button
				type="button"
				aria-label={railOpen ? "收起侧栏" : "展开侧栏"}
				title={railOpen ? "收起侧栏" : "展开侧栏"}
				onClick={onToggleRail}
				className={ICON_BUTTON}
			>
				{railOpen ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
			</button>

			<div className="ml-1 flex min-w-0 items-baseline gap-2">
				<h1 className="min-w-0 truncate text-[13px] font-semibold leading-5 tracking-[-0.01em]">{title}</h1>
				{messages.length > 0 ? (
					<span className="shrink-0 text-[11px] leading-4 text-muted-foreground">{messages.length} 条消息</span>
				) : null}
			</div>

			<SessionMenu session={summary} className="opacity-100" />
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
			<div className="ml-auto flex min-w-0 items-center gap-1">
				{cwd ? (
					<span
						title={cwd}
						className="mr-1 hidden min-w-0 items-center gap-1.5 rounded-full bg-secondary/70 px-2 py-1 text-[11px] leading-4 text-muted-foreground md:flex"
					>
						<FolderClosed className="size-3 shrink-0" />
						<span className="max-w-[140px] truncate">{baseName(cwd)}</span>
					</span>
				) : null}
				<button
					type="button"
					aria-label={panelOpen ? "收起面板" : "展开面板"}
					title={panelOpen ? "收起面板" : "展开面板"}
					aria-pressed={panelOpen}
					onClick={onTogglePanel}
					className={ICON_BUTTON}
				>
					{panelOpen ? <PanelRightClose className="size-4" /> : <PanelRightOpen className="size-4" />}
				</button>
			</div>
		</header>
	);
}
