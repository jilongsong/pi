// The permanent left navigation: brand, the single primary action, the two
// workbench entries, and the settings entry. Session history and the workspace
// live in the right panel; this column never turns into a list.
//
// Visual language mirrors the system settings nav: every row is a `NavItem`
// with the same radius, hover, and spacing so the column reads as one family.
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
	onClick,
}: {
	icon: LucideIcon;
	label: string;
	hint: string;
	open: boolean;
	onClick?: () => void;
}) {
	return (
		<button
			type="button"
			title={open ? hint : label}
			onClick={onClick}
			className={cn(
				"group flex h-9 w-full items-center gap-2.5 rounded-[9px] text-[12.5px]",
				"transition-colors duration-200 hover:bg-white/60 hover:text-foreground",
				"dark:hover:bg-white/[0.06]",
				"text-muted-foreground",
				open ? "px-2.5" : "justify-center px-0",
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
					<div className="px-2.5 pb-1.5 text-[10px] font-medium uppercase leading-4 tracking-[0.14em] text-muted-foreground/60">
						工作台
					</div>
				) : null}
				<NavItem icon={LibraryBig} label="能力库" hint="技能、连接器与工具" open={open} />
				<NavItem icon={Workflow} label="自动化任务" hint="定时与触发任务" open={open} />
			</nav>

			<div className="p-2.5">
				<NavItem
					icon={Settings}
					label="系统设置"
					hint="主题与模型"
					open={open}
					onClick={() => setSettingsOpen(true)}
				/>
			</div>

			<SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
		</aside>
	);
}