// Per-project actions: create in this directory, rename, pin, make default, and
// remove it from the rail. Removal never touches the session files.
import { FolderPlus, MoreHorizontal, Pencil, Pin, PinOff, Star, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Project } from "../../contract/api.ts";
import { fetchSessions, removeProject, updateProject } from "../api.ts";
import { Button } from "../ui/components/button.tsx";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../ui/components/dialog.tsx";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "../ui/components/dropdown-menu.tsx";
import { Input } from "../ui/components/input.tsx";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";

export function ProjectMenu({
	project,
	onCreate,
	alwaysVisible = false,
	className,
}: {
	project: Project;
	onCreate?: () => void;
	/** Settings rows show the trigger permanently; the rail reveals it on hover. */
	alwaysVisible?: boolean;
	className?: string;
}) {
	const projects = useStore((state) => state.projects);
	const setProjects = useStore((state) => state.setProjects);
	const setSessions = useStore((state) => state.setSessions);
	const setError = useStore((state) => state.setError);
	const [renaming, setRenaming] = useState(false);
	const [removing, setRemoving] = useState(false);
	const [name, setName] = useState(project.name);
	const [busy, setBusy] = useState(false);

	const apply = async (patch: { name?: string; pinned?: boolean; makeDefault?: boolean }): Promise<void> => {
		if (busy) return;
		setBusy(true);
		try {
			setProjects(await updateProject({ path: project.path, ...patch }));
			setError(null);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	const remove = async (): Promise<void> => {
		if (busy) return;
		setBusy(true);
		try {
			setProjects(await removeProject(project.path));
			// The rail must drop the group now, not on the next host event.
			const list = await fetchSessions();
			setSessions(list.sessions);
			setError(null);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button
						type="button"
						aria-label="工作空间操作"
						title="工作空间操作"
						className={cn(
							"grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-opacity hover:bg-secondary hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100",
							alwaysVisible ? "opacity-100" : "opacity-0 group-hover/project:opacity-100",
							className,
						)}
						onClick={(event) => event.stopPropagation()}
					>
						<MoreHorizontal className="size-3.5" />
					</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
					{onCreate ? (
						<>
							<DropdownMenuItem onSelect={onCreate}>
								<FolderPlus />
								在此项目新建会话
							</DropdownMenuItem>
							<DropdownMenuSeparator />
						</>
					) : null}
					<DropdownMenuItem onSelect={() => {
						setName(project.name);
						setRenaming(true);
					}}>
						<Pencil />
						重命名
					</DropdownMenuItem>
					<DropdownMenuItem disabled={busy} onSelect={() => void apply({ pinned: !project.pinned })}>
						{project.pinned ? <PinOff /> : <Pin />}
						{project.pinned ? "取消置顶" : "置顶"}
					</DropdownMenuItem>
					<DropdownMenuItem
						disabled={busy || project.isDefault}
						onSelect={() => void apply({ makeDefault: true })}
					>
						<Star />
						设为默认工作空间
					</DropdownMenuItem>
					<DropdownMenuSeparator />
					<DropdownMenuItem
						disabled={busy || projects.length <= 1}
						title={projects.length <= 1 ? "至少保留一个工作空间。" : undefined}
						onSelect={() => setRemoving(true)}
						className="text-destructive-text focus:bg-destructive/10 focus:text-destructive-text"
					>
						<Trash2 />
						移除工作空间
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>

			<Dialog open={renaming} onOpenChange={setRenaming}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>重命名工作空间</DialogTitle>
						<DialogDescription>名称只影响侧栏和设置页，目录路径不变。</DialogDescription>
					</DialogHeader>
					<form
						className="mt-5"
						onSubmit={(event) => {
							event.preventDefault();
							const value = name.trim();
							if (!value) return;
							setRenaming(false);
							void apply({ name: value });
						}}
					>
						<Input
							autoFocus
							value={name}
							maxLength={120}
							onChange={(event) => setName(event.target.value)}
							placeholder="例如：主仓库"
						/>
						<DialogFooter>
							<Button type="button" variant="ghost" onClick={() => setRenaming(false)}>
								取消
							</Button>
							<Button type="submit" disabled={busy || name.trim().length === 0}>
								保存
							</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>

			<Dialog open={removing} onOpenChange={setRemoving}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>移除这个工作空间？</DialogTitle>
						<DialogDescription>
							只是不再显示在侧栏，目录和会话文件都会保留；重新添加同一目录即可恢复。
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button type="button" variant="ghost" onClick={() => setRemoving(false)}>
							取消
						</Button>
						<Button
							type="button"
							variant="destructive"
							disabled={busy}
							onClick={() => {
								setRemoving(false);
								void remove();
							}}
						>
							移除
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
