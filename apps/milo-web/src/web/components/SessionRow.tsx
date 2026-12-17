// One session row in the rail: run badge, title, relative time, and the hover
// actions menu. Shared by the project groups and the search results.
import type { SessionSummary } from "../../contract/api.ts";
import { formatRelativeTime, sessionTitle } from "../lib/session.ts";
import { cn } from "../lib/utils.ts";
import { SessionMenu } from "./SessionMenu.tsx";

export function SessionRow({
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
	// The stored title is normalized by the server; older rows and a just-sent
	// first message still go through the same derivation here.
	const title = sessionTitle(session.title);
	return (
		<div className="group/session relative">
			<button
				type="button"
				// The active row stays clickable: from another view it is the way
				// back to this conversation, and re-opening it is a no-op.
				disabled={busy}
				title={title}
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
				<span className="min-w-0 flex-1 truncate text-[13px] leading-[18px]">{title}</span>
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
