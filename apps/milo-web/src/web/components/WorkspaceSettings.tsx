// The settings page for the rail's directories: the default for new sessions,
// the project list with counts and trust state, and directories found on disk
// that the user can add with one click.
import { FolderClosed, FolderPlus, Pin, Plus, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { updateProject } from "../api.ts";
import { formatRelativeTime } from "../lib/session.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { Button } from "../ui/components/button.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/components/select.tsx";
import { AddProjectDialog } from "./AddProjectDialog.tsx";
import { ProjectMenu } from "./ProjectMenu.tsx";

export function WorkspaceSettings() {
	const projects = useStore((state) => state.projects);
	const unregistered = useStore((state) => state.unregistered);
	const defaultPath = useStore((state) => state.defaultPath);
	const setProjects = useStore((state) => state.setProjects);
	const setError = useStore((state) => state.setError);
	const [adding, setAdding] = useState(false);
	const [initialPath, setInitialPath] = useState<string | undefined>(undefined);

	const chooseDefault = async (path: string): Promise<void> => {
		try {
			setProjects(await updateProject({ path, makeDefault: true }));
			setError(null);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	const add = (path?: string): void => {
		setInitialPath(path);
		setAdding(true);
	};

	return (
		<div className="space-y-6">
			<section className="rounded-[14px] border border-border/70 bg-secondary/25 p-4">
				<div className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted-foreground/75">
					默认工作空间
				</div>
				<div className="mt-2">
					<Select value={defaultPath ?? undefined} onValueChange={(value) => void chooseDefault(value)}>
						<SelectTrigger className="bg-surface">
							<SelectValue placeholder="选择一个工作空间" />
						</SelectTrigger>
						<SelectContent>
							{projects.map((project) => (
								<SelectItem key={project.path} value={project.path}>
									{project.name}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<p className="mt-2 text-[11px] leading-5 text-muted-foreground">
					启动时侧栏默认展开这里；“新建任务”没有指定项目时，会话也创建在这个目录。
				</p>
			</section>

			<section>
				<div className="mb-2 flex items-center justify-between px-1">
					<div>
						<div className="text-[13px] font-semibold">工作空间</div>
						<div className="text-[11px] text-muted-foreground">
							{projects.length} 个目录 · 共{" "}
							{projects.reduce((total, project) => total + project.sessionCount, 0)} 个会话
						</div>
					</div>
					<Button type="button" size="sm" variant="outline" onClick={() => add()}>
						<Plus />
						添加目录
					</Button>
				</div>

				<div className="overflow-hidden rounded-[12px] border border-border/70">
					<div className="hidden grid-cols-[1fr_64px_96px_32px] gap-3 border-b border-border/60 bg-secondary/25 px-3 py-1.5 text-[10px] uppercase tracking-[0.06em] text-muted-foreground/65 sm:grid">
						<span>目录</span>
						<span className="text-right">会话</span>
						<span>最近使用</span>
						<span />
					</div>
					{projects.map((project, index) => (
						<div
							key={project.path}
							className={cn(
								"group/project flex items-center gap-3 px-3 py-2 hover:bg-secondary/25",
								index > 0 && "border-t border-border/50",
							)}
						>
							<button
								type="button"
								aria-label={project.isDefault ? "当前默认工作空间" : "设为默认工作空间"}
								title={project.isDefault ? "当前默认工作空间" : "设为默认工作空间"}
								disabled={project.isDefault}
								onClick={() => void chooseDefault(project.path)}
								className={cn(
									"grid size-4 shrink-0 place-items-center rounded-full border transition-colors",
									project.isDefault ? "border-primary" : "border-black/20 hover:border-primary/60 dark:border-white/25",
								)}
							>
								{project.isDefault ? <span className="size-2 rounded-full bg-primary" /> : null}
							</button>

							<div className="min-w-0 flex-1">
								<div className="flex items-center gap-1.5">
									<FolderClosed className="size-3.5 shrink-0 text-muted-foreground" />
									<span className="truncate text-[12.5px] font-medium">{project.name}</span>
									{project.pinned ? (
										<span className="grid size-4 place-items-center rounded-[4px] bg-black/[0.04] text-muted-foreground/70 dark:bg-white/[0.07]">
											<Pin className="size-2.5" />
										</span>
									) : null}
									{project.isDefault ? (
										<span className="rounded-[4px] bg-black/[0.045] px-1 text-[9.5px] leading-[15px] text-muted-foreground/70 dark:bg-white/[0.07]">
											默认
										</span>
									) : null}
									{!project.trusted ? (
										<span
											className="flex items-center gap-0.5 rounded-[4px] bg-amber-500/10 px-1 text-[9.5px] leading-[15px] text-amber-700 dark:text-amber-400"
											title="打开该目录的会话时，只会加载用户级资源，直到在页面上选择信任。"
										>
											<ShieldAlert className="size-2.5" />
											未信任
										</span>
									) : null}
								</div>
								<div className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground/70">
									{project.path}
								</div>
							</div>

							<div className="hidden w-16 shrink-0 text-right text-[11.5px] tabular-nums text-muted-foreground sm:block">
								{project.sessionCount}
							</div>
							<div className="hidden w-24 shrink-0 text-[11px] text-muted-foreground/75 sm:block">
								{project.lastUsedAt > 0 ? formatRelativeTime(project.lastUsedAt) : "未使用"}
							</div>
							<ProjectMenu project={project} alwaysVisible />
						</div>
					))}
				</div>
			</section>

			{unregistered.length > 0 ? (
				<section>
					<div className="mb-2 flex items-baseline justify-between px-1">
						<div>
							<div className="text-[13px] font-semibold">未加入的目录</div>
							<div className="text-[11px] text-muted-foreground">
								这些目录里还有历史会话，添加后就会出现在侧栏。
							</div>
						</div>
					</div>
					<div className="space-y-0.5 rounded-[12px] border border-border/70 p-1">
						{unregistered.map((entry) => (
							<button
								key={entry.path}
								type="button"
								onClick={() => add(entry.path)}
								className="flex w-full items-center gap-2 rounded-[8px] px-2 py-2 text-left transition-colors hover:bg-secondary/40"
							>
								<FolderPlus className="size-3.5 shrink-0 text-muted-foreground" />
								<span className="min-w-0 flex-1">
									<span className="block truncate text-[12px] leading-4">{entry.path}</span>
									<span className="block text-[10.5px] leading-4 text-muted-foreground/70">
										{entry.sessionCount} 个会话 · {formatRelativeTime(entry.lastUsedAt)}
									</span>
								</span>
								<span className="shrink-0 text-[11px] font-medium text-primary">添加</span>
							</button>
						))}
					</div>
				</section>
			) : null}

			<p className="px-1 text-[11px] leading-5 text-muted-foreground/70">
				移除工作空间只会把它从侧栏隐藏，会话文件仍在原目录；路径比较在 Windows 上不区分大小写。
			</p>

			<AddProjectDialog open={adding} initialPath={initialPath} onOpenChange={setAdding} />
		</div>
	);
}
