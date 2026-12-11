// System settings shell: navigation plus the appearance page. The model page
// is its own component because it owns provider/model configuration state.
import { Check, Monitor, Moon, Palette, Server, Sun, X } from "lucide-react";
import { useEffect, useState } from "react";
import { applyTheme, readTheme, type Theme } from "../lib/theme.ts";
import { cn } from "../lib/utils.ts";
import { ModelSettings } from "./ModelSettings.tsx";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "../ui/components/dialog.tsx";

type Tab = "theme" | "models";

const THEMES: Array<{ id: Theme; label: string; description: string; icon: typeof Sun }> = [
	{ id: "system", label: "跟随系统", description: "随 macOS 外观自动切换", icon: Monitor },
	{ id: "light", label: "浅色", description: "始终使用浅色界面", icon: Sun },
	{ id: "dark", label: "深色", description: "始终使用深色界面", icon: Moon },
];

const PREVIEW: Record<Theme, string> = {
	system: "bg-[linear-gradient(135deg,#f5f5f7_0%,#f5f5f7_50%,#1c1c1e_50%,#1c1c1e_100%)]",
	light: "bg-[#f5f5f7]",
	dark: "bg-[#1c1c1e]",
};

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

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent containerClassName="max-w-[960px]" className="p-0" showClose={false}>
				<div className="flex h-[min(680px,calc(100vh-3rem))] flex-col overflow-hidden sm:flex-row">
					<aside className="flex shrink-0 flex-col border-b border-border/70 bg-secondary/35 p-3 sm:w-[188px] sm:border-b-0 sm:border-r">
						<div className="px-2 pb-4 pt-1">
							<DialogTitle className="text-[15px] font-semibold tracking-tight">系统设置</DialogTitle>
							<DialogDescription className="text-[11px] leading-4 text-muted-foreground">
								当前工作区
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
						</nav>
						<div className="mt-auto hidden px-2 pt-4 text-[10px] leading-4 text-muted-foreground/60 sm:block">
							Milo · 本机设置
						</div>
					</aside>

					<div className="flex min-h-0 min-w-0 flex-1 flex-col">
						<div className="flex items-start justify-between gap-4 border-b border-border/70 px-5 py-4 sm:px-6">
							<div className="min-w-0">
								<div className="text-[16px] font-semibold tracking-tight">
									{tab === "theme" ? "主题" : "模型"}
								</div>
								<div className="mt-0.5 text-[11.5px] leading-5 text-muted-foreground">
									{tab === "theme"
										? "选择界面外观，立即生效并保存在本机。"
										: "配置提供方、模型名称与上下文限制；模型列表可从提供方拉取。"}
								</div>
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
							{tab === "theme" ? (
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
													<div
														className={cn(
															"relative h-[76px] overflow-hidden rounded-[9px] border border-black/5",
															PREVIEW[id],
														)}
													>
														<div className="absolute left-2 top-2 h-1.5 w-8 rounded-full bg-white/70" />
														<div className="absolute left-2 top-5 h-8 w-[58%] rounded-[4px] bg-white/45" />
														<div className="absolute bottom-2 left-2 right-2 h-1 rounded-full bg-white/35" />
													</div>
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
