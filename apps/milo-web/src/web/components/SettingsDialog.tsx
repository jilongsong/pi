// System settings shell: navigation plus the appearance page. The model and
// workspace pages are their own components because they own server state.
import { Check, FolderClosed, Monitor, Moon, Palette, Server, Sun, X } from "lucide-react";
import { useEffect, useState } from "react";
import { applyTheme, readTheme, type Theme } from "../lib/theme.ts";
import { cn } from "../lib/utils.ts";
import { ModelSettings } from "./ModelSettings.tsx";
import { WorkspaceSettings } from "./WorkspaceSettings.tsx";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "../ui/components/dialog.tsx";

type Tab = "theme" | "models" | "workspace";

const THEMES: Array<{ id: Theme; label: string; description: string; icon: typeof Sun }> = [
	{ id: "system", label: "跟随系统", description: "随 macOS 外观自动切换", icon: Monitor },
	{ id: "light", label: "浅色", description: "始终使用浅色界面", icon: Sun },
	{ id: "dark", label: "深色", description: "始终使用深色界面", icon: Moon },
];

/* Each card previews a window in that theme; "system" splits the window itself. */
const PREVIEW: Record<Theme, string> = {
	system: "bg-[linear-gradient(135deg,#ffffff_0%,#ffffff_50%,#1c1c1e_50%,#1c1c1e_100%)]",
	light: "bg-white",
	dark: "bg-[#1c1c1e]",
};

function ThemePreview({ theme }: { theme: Theme }) {
	return (
		<div className="relative h-[76px] overflow-hidden rounded-[9px] border border-black/[0.06] bg-[#e9e9ec] dark:border-white/10 dark:bg-[#2a2a2c]">
			<div className={cn("absolute inset-x-1.5 bottom-0 top-[7px] overflow-hidden rounded-t-[6px]", PREVIEW[theme])}>
				<div className="flex items-center gap-[3px] px-2 pt-[6px]">
					<span className="size-[3.5px] rounded-full bg-black/20 dark:bg-white/25" />
					<span className="size-[3.5px] rounded-full bg-black/20 dark:bg-white/25" />
					<span className="size-[3.5px] rounded-full bg-black/20 dark:bg-white/25" />
				</div>
				<div className="mt-1.5 flex gap-1 px-2">
					<span className="h-7 w-[26%] rounded-[3px] bg-black/[0.07] dark:bg-white/10" />
					<span className="flex-1 space-y-1">
						<span className="block h-1 w-11/12 rounded-full bg-black/[0.09] dark:bg-white/[0.14]" />
						<span className="block h-1 w-3/4 rounded-full bg-black/[0.07] dark:bg-white/[0.1]" />
						<span className="block h-1 w-2/3 rounded-full bg-black/[0.05] dark:bg-white/[0.08]" />
					</span>
				</div>
			</div>
		</div>
	);
}

export function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (next: boolean) => void }) {
	const [tab, setTab] = useState<Tab>("theme");
	const [theme, setTheme] = useState<Theme>(() => readTheme());

	useEffect(() => {
		if (open) setTheme(readTheme());
	}, [open]);

	const chooseTheme = (next: Theme): void => {
		applyTheme(next);
		setTheme(next);
	};

	const title = tab === "theme" ? "主题" : tab === "models" ? "模型" : "工作空间";
	const description =
		tab === "theme"
			? "选择界面外观，立即生效并保存在本机。"
			: tab === "models"
				? "配置提供方、模型名称与上下文限制；模型列表可从提供方拉取。"
				: "设置新会话的默认目录，并管理侧栏里出现的项目。";

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent containerClassName="max-w-[960px]" className="p-0" showClose={false}>
				<div className="flex h-[min(600px,calc(100vh-3rem))] flex-col overflow-hidden sm:flex-row">
					<aside className="flex shrink-0 flex-col border-b border-border/70 bg-secondary/35 p-3 sm:w-[188px] sm:border-b-0 sm:border-r">
						<div className="px-2 pb-4 pt-1">
							<DialogTitle className="text-[15px] font-semibold tracking-tight">系统设置</DialogTitle>
							<DialogDescription className="text-[11px] leading-4 text-muted-foreground">
								外观、模型与工作空间
							</DialogDescription>
						</div>
						<nav className="flex gap-1 sm:flex-col">
							<button
								type="button"
								onClick={() => setTab("theme")}
								className={cn(
									"flex h-9 items-center gap-2 rounded-[9px] px-2.5 text-[12.5px] transition-colors",
									tab === "theme"
										? "bg-white text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.05)] dark:bg-white/[0.12]"
										: "text-muted-foreground hover:bg-white/60 hover:text-foreground dark:hover:bg-white/[0.06]",
								)}
							>
								<Palette className="size-4" />
								<span className="flex-1 text-left">主题</span>
							</button>
							<button
								type="button"
								onClick={() => setTab("models")}
								className={cn(
									"flex h-9 items-center gap-2 rounded-[9px] px-2.5 text-[12.5px] transition-colors",
									tab === "models"
										? "bg-white text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.05)] dark:bg-white/[0.12]"
										: "text-muted-foreground hover:bg-white/60 hover:text-foreground dark:hover:bg-white/[0.06]",
								)}
							>
								<Server className="size-4" />
								<span className="flex-1 text-left">模型</span>
							</button>
							<button
								type="button"
								onClick={() => setTab("workspace")}
								className={cn(
									"flex h-9 items-center gap-2 rounded-[9px] px-2.5 text-[12.5px] transition-colors",
									tab === "workspace"
										? "bg-white text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.05)] dark:bg-white/[0.12]"
										: "text-muted-foreground hover:bg-white/60 hover:text-foreground dark:hover:bg-white/[0.06]",
								)}
							>
								<FolderClosed className="size-4" />
								<span className="flex-1 text-left">工作空间</span>
							</button>
						</nav>
						<div className="mt-auto hidden px-2 pt-4 text-[10px] leading-4 text-muted-foreground/60 sm:block">
							Milo · 本机设置
						</div>
					</aside>

					<div className="flex min-h-0 min-w-0 flex-1 flex-col">
						<div className="flex items-start justify-between gap-4 border-b border-border/70 px-5 py-4 sm:px-6">
							<div className="min-w-0">
								<div className="text-[16px] font-semibold tracking-tight">{title}</div>
								<div className="mt-0.5 text-[11.5px] leading-5 text-muted-foreground">{description}</div>
							</div>
							<DialogClose asChild>
								<button
									type="button"
									aria-label="关闭设置"
									className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
								>
									<X className="size-4" />
								</button>
							</DialogClose>
						</div>

						<div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
							{tab === "workspace" ? (
								<WorkspaceSettings />
							) : tab === "theme" ? (
								<div className="space-y-3">
									<div className="grid gap-2 sm:grid-cols-3">
										{THEMES.map(({ id, label, description, icon: Icon }) => {
											const selected = theme === id;
											return (
												<button
													key={id}
													type="button"
													aria-pressed={selected}
													onClick={() => chooseTheme(id)}
													className={cn(
														"rounded-[14px] border p-2 text-left transition-all duration-150",
														selected
															? "border-primary/60 bg-primary/[0.04] shadow-[0_0_0_1px_rgba(0,113,227,0.12)]"
															: "border-border/70 hover:border-border hover:bg-secondary/25",
													)}
												>
													<ThemePreview theme={id} />
													<div className="mt-2 flex items-center gap-1.5 px-0.5">
														<Icon className="size-3.5 text-muted-foreground" />
														<span className="flex-1 text-[12px] font-medium">{label}</span>
														{selected ? <Check className="size-3.5 text-primary" /> : null}
													</div>
													<div className="mt-0.5 px-0.5 text-[10.5px] leading-4 text-muted-foreground/80">
														{description}
													</div>
												</button>
											);
										})}
									</div>
									<p className="text-[11px] leading-5 text-muted-foreground">
										选中“跟随系统”时，系统外观变化会实时同步；手动选择会覆盖系统设置。
									</p>
								</div>
							) : (
								<ModelSettings active={open && tab === "models"} />
							)}
						</div>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
}
