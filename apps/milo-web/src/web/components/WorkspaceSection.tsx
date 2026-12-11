// The workspace picker lives inside the right panel's session tab as a collapsible
// section rather than a modal. It shows the current cwd, lets the user edit the
// path inline, and offers one-click shortcuts to well-known folders. Collapsing
// it keeps the session history uncluttered while the workspace stays one click away.
import { Check, ChevronDown, FolderClosed, Loader2, Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import { switchWorkspace } from "../api.ts";
import { baseName } from "../lib/session.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";

const SHORTCUTS = [
	{ label: "主仓库", path: "D:/workspace/pi" },
	{ label: "milo-web", path: "D:/workspace/pi/apps/milo-web" },
	{ label: "用户目录", path: "C:/Users/Admin" },
];

export function WorkspaceSection() {
	const cwd = useStore((state) => state.cwd);
	const load = useStore((state) => state.load);
	const [collapsed, setCollapsed] = useState(false);
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!editing) {
			setDraft("");
			setError(null);
		}
	}, [editing]);

	const apply = async (path: string): Promise<void> => {
		if (busy) return;
		setBusy(true);
		setError(null);
		try {
			const snapshot = await switchWorkspace(path);
			load(snapshot);
			setEditing(false);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	const current = baseName(cwd) || "未选择目录";

	return (
		<div className="shrink-0 px-1.5 pb-1.5">
			<button
				type="button"
				onClick={() => setCollapsed((value) => !value)}
				aria-expanded={!collapsed}
				className={cn(
					"flex w-full items-center gap-2 rounded-[9px] px-2.5 py-2 text-left transition-colors duration-200",
					"hover:bg-white/60 dark:hover:bg-white/[0.06]",
				)}
			>
				<span className="grid size-6 shrink-0 place-items-center rounded-[7px] bg-white/70 text-muted-foreground dark:bg-white/[0.06]">
					<FolderClosed className="size-3.5" />
				</span>
				<span className="min-w-0 flex-1">
					<span className="block truncate text-[12px] font-medium leading-4 text-foreground">{current}</span>
					<span className="block truncate font-mono text-[10px] leading-4 text-muted-foreground/70" title={cwd}>
						{cwd || "未选择目录"}
					</span>
				</span>
				<ChevronDown
					className={cn(
						"size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-apple",
						collapsed ? "-rotate-90" : "rotate-0",
					)}
				/>
			</button>

			{collapsed ? null : (
				<div className="animate-panel-in mt-1 rounded-[12px] border border-border/70 bg-secondary/25 p-2.5">
					{editing ? (
						<div className="space-y-2">
							<input
								value={draft}
								onChange={(event) => setDraft(event.target.value)}
								onKeyDown={(event) => {
									if (event.key === "Enter") void apply(draft.trim());
									if (event.key === "Escape") setEditing(false);
								}}
								placeholder="输入目录的完整路径"
								autoFocus
								className="h-8 w-full rounded-lg border border-border/80 bg-background px-2.5 font-mono text-[11.5px] outline-none focus:shadow-[0_0_0_3px_rgba(0,113,227,0.12)]"
							/>
							<div className="flex items-center justify-end gap-1.5">
								<button
									type="button"
									onClick={() => setEditing(false)}
									className="h-7 rounded-lg px-2.5 text-[11.5px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
								>
									取消
								</button>
								<button
									type="button"
									disabled={busy || draft.trim().length === 0}
									onClick={() => void apply(draft.trim())}
									className="flex h-7 items-center gap-1.5 rounded-lg bg-primary px-3 text-[11.5px] font-medium text-primary-foreground transition-all hover:brightness-110 disabled:opacity-50"
								>
									{busy ? <Loader2 className="size-3 animate-spin" /> : null}
									切换
								</button>
							</div>
						</div>
					) : (
						<div className="flex items-center justify-between gap-2">
							<span className="text-[10.5px] leading-4 text-muted-foreground/70">
								新会话在此目录下创建
							</span>
							<button
								type="button"
								onClick={() => {
									setDraft(cwd);
									setEditing(true);
								}}
								title="编辑路径"
								className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
							>
								<Pencil className="size-3.5" />
							</button>
						</div>
					)}

					{error ? (
						<div className="mt-2 rounded-lg border border-destructive/20 bg-destructive/[0.04] px-2.5 py-1.5 text-[10.5px] leading-4 text-destructive">
							{error}
						</div>
					) : null}

					<div className={cn("grid gap-0.5", editing ? "mt-2" : "mt-1.5")}>
						{SHORTCUTS.map((item) => {
							const active = cwd.replace(/\\/g, "/").toLowerCase() === item.path.toLowerCase();
							return (
								<button
									key={item.path}
									type="button"
									disabled={busy || active}
									onClick={() => void apply(item.path)}
									className={cn(
										"flex items-center gap-2 rounded-[9px] px-2 py-1.5 text-left transition-colors",
										active
											? "bg-primary/[0.06] text-foreground"
											: "text-muted-foreground hover:bg-white/60 hover:text-foreground dark:hover:bg-white/[0.06]",
									)}
								>
									<FolderClosed className="size-3.5 shrink-0" />
									<span className="min-w-0 flex-1">
										<span className="block truncate text-[11.5px] font-medium leading-4">{item.label}</span>
										<span className="block truncate font-mono text-[9.5px] leading-4 text-muted-foreground/60">
											{item.path}
										</span>
									</span>
									{active ? <Check className="size-3.5 shrink-0 text-primary" /> : null}
								</button>
							);
						})}
					</div>
				</div>
			)}
		</div>
	);
}