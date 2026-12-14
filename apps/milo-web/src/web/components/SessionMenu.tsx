// Per-session actions: rename, compact, export and delete. The delete dialog
// names what will be lost and refuses to pretend the running turn survives.
import { Download, Layers, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import type { SessionSummary } from "../../contract/api.ts";
import { compactSession } from "../api.ts";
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
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
} from "../ui/components/dropdown-menu.tsx";
import { Button } from "../ui/components/button.tsx";
import { Input } from "../ui/components/input.tsx";
import { useSessionActions } from "../lib/useSessionActions.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";

export function SessionMenu({ session, className }: { session: SessionSummary; className?: string }) {
	const { busy, rename, remove, download } = useSessionActions();
	const loadCurrent = useStore((state) => state.loadCurrent);
	const setError = useStore((state) => state.setError);
	const [renaming, setRenaming] = useState(false);
	const [deleting, setDeleting] = useState(false);
	const [compacting, setCompacting] = useState(false);
	const [name, setName] = useState(session.title);

	const openRename = (): void => {
		setName(session.title);
		setRenaming(true);
	};

	const compact = async (): Promise<void> => {
		if (compacting) return;
		setCompacting(true);
		try {
			loadCurrent(await compactSession(session.id));
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setCompacting(false);
		}
	};

	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button
						type="button"
						aria-label="会话操作"
						title="会话操作"
						className={cn(
							"grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-secondary hover:text-foreground focus-visible:opacity-100 group-hover/session:opacity-100 data-[state=open]:opacity-100",
							className,
						)}
						onClick={(event) => event.stopPropagation()}
					>
						<MoreHorizontal className="size-3.5" />
					</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
					<DropdownMenuItem onSelect={openRename}>
						<Pencil />
						重命名
					</DropdownMenuItem>
					<DropdownMenuItem
						disabled={compacting || session.running}
						onSelect={() => void compact()}
						title={session.running ? "运行中不能压缩，先停止当前回合。" : "把较早的上下文总结成一段，释放窗口"}
					>
						<Layers />
						压缩上下文
					</DropdownMenuItem>
					<DropdownMenuSub>
						<DropdownMenuSubTrigger>
							<Download />
							导出
						</DropdownMenuSubTrigger>
						<DropdownMenuSubContent>
							<DropdownMenuItem onSelect={() => download(session.id, "jsonl")}>
								JSONL（完整会话）
							</DropdownMenuItem>
							<DropdownMenuItem
								disabled={!session.persisted}
								onSelect={() => download(session.id, "html")}
								title={session.persisted ? undefined : "先发送一条消息再导出 HTML。"}
							>
								HTML（可分享）
							</DropdownMenuItem>
						</DropdownMenuSubContent>
					</DropdownMenuSub>
					<DropdownMenuSeparator />
					<DropdownMenuItem
						disabled={!session.persisted}
						onSelect={() => setDeleting(true)}
						title={session.persisted ? undefined : "这个会话还没有落盘，切换走后会自动消失。"}
						className="text-destructive-text focus:bg-destructive/10 focus:text-destructive-text"
					>
						<Trash2 />
						删除
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>

			<Dialog open={renaming} onOpenChange={setRenaming}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>重命名会话</DialogTitle>
						<DialogDescription>标题只影响侧栏和导出的文件名。</DialogDescription>
					</DialogHeader>
					<form
						className="mt-5"
						onSubmit={(event) => {
							event.preventDefault();
							const value = name.trim();
							if (!value) return;
							setRenaming(false);
							void rename(session.id, value);
						}}
					>
						<Input
							autoFocus
							value={name}
							maxLength={120}
							onChange={(event) => setName(event.target.value)}
							placeholder="例如：修复登录接口超时"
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

			<Dialog open={deleting} onOpenChange={setDeleting}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>删除这个会话？</DialogTitle>
						<DialogDescription>
							{session.running
								? "这个会话正在运行。删除会中止当前回合，并把会话文件移到回收站。"
								: "会话文件会被移到回收站（没有回收站时移到 .trash），无法从这里撤销。"}
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button type="button" variant="ghost" onClick={() => setDeleting(false)}>
							取消
						</Button>
						<Button
							type="button"
							variant="destructive"
							disabled={busy}
							onClick={() => {
								setDeleting(false);
								void remove(session.id);
							}}
						>
							删除
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
