// The only permanent chrome: a 64px icon rail that expands to a 240px session
// panel. The list is the host's sessions for this cwd; a fresh session may not
// have a file yet and is still shown. Session actions live in SessionMenu.
import { Folder, MessageSquare } from "lucide-react";
import { baseName, formatRelativeTime, truncate } from "../lib/session.ts";
import { useSessionActions } from "../lib/useSessionActions.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { SessionMenu } from "./SessionMenu.tsx";

export function Rail({ open }: { open: boolean }) {
	const cwd = useStore((state) => state.cwd);
	const sessions = useStore((state) => state.sessions);
	const sessionId = useStore((state) => state.sessionId);
	const { busy, open: switchTo } = useSessionActions();

	return (
		<aside
			className={cn(
				// Solid, not glass: with no field behind it a blur has nothing to show.
				"relative z-20 flex shrink-0 flex-col border-r border-border/60 bg-background transition-[width] duration-300 ease-apple dark:bg-white/5",
				open ? "w-60" : "w-16",
			)}
		>
			<div className={cn("flex items-center gap-2 px-3 pt-3", open ? "" : "justify-center")}>
				<img src="/logo.png" alt="Milo" className="size-7 shrink-0 select-none" draggable={false} />
				{open ? <span className="mr-auto text-[14px] font-semibold tracking-tight">Milo</span> : null}
			</div>

			<nav className="mt-4 flex-1 overflow-y-auto px-2">
				{open ? <div className="px-2 pb-1.5 text-[11px] leading-4 text-muted-foreground">会话</div> : null}
				<div className="flex flex-col gap-0.5">
					{sessions.map((session) => {
						const active = session.id === sessionId;
						return (
							<div key={session.id} className="group/session relative flex items-center">
								<button
									type="button"
									disabled={busy}
									onClick={() => {
										if (!active) void switchTo(session.id);
									}}
									title={session.title}
									className={cn(
										"flex min-w-0 flex-1 items-center gap-2.5 rounded-[10px] px-2 py-2 text-left transition-colors disabled:opacity-60",
										active ? "bg-selected" : "hover:bg-selected-hover",
										open ? "" : "justify-center",
									)}
								>
									<span className="relative shrink-0">
										<MessageSquare
											className={cn("size-4", active ? "text-foreground" : "text-muted-foreground")}
										/>
										{session.running ? (
											<span className="absolute -right-1 -top-1 size-1.5 animate-pulse rounded-full bg-primary" />
										) : null}
									</span>
									{open ? (
										<span className="min-w-0 flex-1">
											<span
												className={cn(
													"block truncate text-[13px] leading-5",
													active ? "font-medium" : "font-normal",
												)}
											>
												{truncate(session.title, 22)}
											</span>
											<span className="block truncate text-[11px] leading-4 text-muted-foreground">
												{session.messageCount} 条 · {formatRelativeTime(session.updatedAt)}
											</span>
										</span>
									) : null}
								</button>
								{open ? <SessionMenu session={session} className="absolute right-1" /> : null}
							</div>
						);
					})}
					{sessions.length === 0 ? (
						<div className={cn("px-2 py-1.5 text-[11px] text-muted-foreground", open ? "" : "hidden")}>
							暂无会话
						</div>
					) : null}
				</div>
			</nav>

			<div className="px-2 pb-3">
				{open ? (
					<div className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] leading-4 text-muted-foreground">
						<Folder className="size-3.5 shrink-0" />
						<span className="truncate">{cwd || baseName(cwd) || "未选择目录"}</span>
					</div>
				) : null}
			</div>
		</aside>
	);
}
