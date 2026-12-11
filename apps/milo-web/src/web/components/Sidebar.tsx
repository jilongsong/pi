// The permanent left navigation: brand, the single primary action, the two
// workbench entries and the current folder. Session history lives in the right
// panel; this column never turns into a list.
import { ChevronRight, LibraryBig, Plus, Settings, Workflow, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useSessionActions } from "../lib/useSessionActions.ts";
import { cn } from "../lib/utils.ts";
import { SettingsDialog } from "./SettingsDialog.tsx";

const ICON_TILE =
	"grid size-6 shrink-0 place-items-center rounded-[7px] bg-white/70 text-muted-foreground " +
	"shadow-[0_1px_1px_rgba(0,0,0,0.04)] transition-all duration-200 ease-apple " +
	"group-hover:bg-primary/10 group-hover:text-primary dark:bg-white/[0.06] dark:group-hover:bg-primary/20";

function NavItem({
	icon: Icon,
	label,
	hint,
	open,
}: {
	icon: LucideIcon;
	label: string;
	hint: string;
	open: boolean;
}) {
	return (
		<button
			type="button"
			title={open ? hint : label}
			className={cn(
				"group flex h-9 w-full items-center gap-2.5 rounded-[10px] text-[13px] text-muted-foreground",
				"transition-all duration-200 ease-apple hover:bg-white/70 hover:text-foreground",
				"hover:shadow-[0_1px_2px_rgba(0,0,0,0.05)] dark:hover:bg-white/[0.07] dark:hover:shadow-none",
				open ? "px-2" : "justify-center px-0",
			)}
		>
			<span className={ICON_TILE}>
				<Icon className="size-[15px]" />
			</span>
			{open ? (
				<>
					<span className="min-w-0 flex-1 truncate text-left leading-5">{label}</span>
					<ChevronRight className="size-3.5 -translate-x-1 text-muted-foreground/70 opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100" />
				</>
			) : null}
		</button>
	);
}

export function Sidebar({ open }: { open: boolean }) {
	const { busy, create } = useSessionActions();
	const [settingsOpen, setSettingsOpen] = useState(false);

	return (
		<aside
			className={cn(
				"relative z-20 flex shrink-0 flex-col overflow-hidden transition-[width] duration-300 ease-apple",
				open ? "w-[244px]" : "w-[68px]",
			)}
		>
			<div className={cn("flex h-[60px] items-center gap-2.5", open ? "px-4" : "justify-center px-0")}>
				<div className="relative shrink-0">
					<img src="/logo.png" alt="Milo" className="size-8 select-none drop-shadow-sm" draggable={false} />
					<span className="absolute -bottom-0.5 -right-0.5 size-2 rounded-full bg-emerald-500 ring-2 ring-[var(--background)]" />
				</div>
				{open ? (
					<div className="min-w-0">
						<div className="truncate text-[14px] font-semibold leading-5 tracking-[-0.01em]">Milo</div>
						<div className="truncate text-[9.5px] uppercase leading-3 tracking-[0.18em] text-muted-foreground/70">
							agent workspace
						</div>
					</div>
				) : null}
			</div>

			<div className="px-3 pt-1">
				<button
					type="button"
					aria-label="新建任务"
					title="新建任务"
					disabled={busy}
					onClick={() => void create()}
					className={cn(
						"group relative flex h-9 w-full items-center gap-2 overflow-hidden rounded-[11px] bg-primary text-primary-foreground",
						"shadow-[0_1px_2px_rgba(0,0,0,0.18),0_10px_24px_-12px_rgba(0,113,227,0.75)]",
						"transition-all duration-200 ease-apple hover:-translate-y-px hover:brightness-110",
						"active:translate-y-0 active:scale-[0.99] disabled:opacity-60",
						open ? "px-3" : "justify-center px-0",
					)}
				>
					<Plus className="size-4 shrink-0 transition-transform duration-300 ease-apple group-hover:rotate-90" />
					{open ? <span className="text-[13px] font-medium leading-5">新建任务</span> : null}
				</button>
			</div>

			<nav className="mt-5 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2.5">
				{open ? (
					<div className="px-2 pb-1.5 text-[10px] font-medium uppercase leading-4 tracking-[0.14em] text-muted-foreground/60">
						工作台
					</div>
				) : null}
				<NavItem icon={LibraryBig} label="能力库" hint="技能、连接器与工具" open={open} />
				<NavItem icon={Workflow} label="自动化任务" hint="定时与触发任务" open={open} />
			</nav>

			<div className="p-2.5">
				<button
					type="button"
					aria-label="系统设置"
					title="系统设置：主题与模型"
					onClick={() => setSettingsOpen(true)}
					className={cn(
						"group flex w-full items-center gap-2 rounded-[12px] bg-white/60 text-muted-foreground transition-colors duration-200 hover:bg-white/85 hover:text-foreground dark:bg-white/[0.05] dark:hover:bg-white/[0.08]",
						open ? "px-2 py-2" : "justify-center px-0 py-1.5",
					)}
				>
					<span className="grid size-7 shrink-0 place-items-center rounded-[8px] bg-gradient-to-br from-[#f1f5f9] to-[#e2e8f0] text-[#64748b] transition-colors group-hover:text-foreground dark:from-[#22252b] dark:to-[#1a1c21] dark:text-[#a1a1aa]">
						<Settings className="size-3.5 transition-transform duration-300 group-hover:rotate-45" />
					</span>
					{open ? (
						<div className="min-w-0 flex-1 text-left">
							<div className="truncate text-[12px] font-medium leading-4">系统设置</div>
							<div className="truncate text-[10px] leading-3.5 text-muted-foreground/80">主题与模型</div>
						</div>
					) : null}
				</button>
			</div>

			<SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
		</aside>
	);
}
