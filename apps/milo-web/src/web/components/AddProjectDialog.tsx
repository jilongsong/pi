// Add a directory to the rail. Directories found on disk but not registered are
// offered as one-click suggestions, which is how old sessions come back.
import { FolderPlus, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { addProject, fetchSessions } from "../api.ts";
import { baseName } from "../lib/session.ts";
import { Button } from "../ui/components/button.tsx";
import { Checkbox } from "../ui/components/checkbox.tsx";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../ui/components/dialog.tsx";
import { Input } from "../ui/components/input.tsx";
import { failureText } from "../lib/failure.ts";
import { useStore } from "../store.ts";

export function AddProjectDialog({
	open,
	initialPath,
	onOpenChange,
}: {
	open: boolean;
	initialPath?: string;
	onOpenChange: (next: boolean) => void;
}) {
	const unregistered = useStore((state) => state.unregistered);
	const setProjects = useStore((state) => state.setProjects);
	const setSessions = useStore((state) => state.setSessions);
	const setError = useStore((state) => state.setError);
	const [path, setPath] = useState("");
	const [name, setName] = useState("");
	const [nameTouched, setNameTouched] = useState(false);
	const [makeDefault, setMakeDefault] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setLocalError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		const start = initialPath ?? "";
		setPath(start);
		setName(baseName(start));
		setNameTouched(false);
		setMakeDefault(false);
		setLocalError(null);
	}, [open, initialPath]);

	const choosePath = (next: string): void => {
		setPath(next);
		if (!nameTouched) setName(baseName(next));
	};

	const submit = async (): Promise<void> => {
		const target = path.trim();
		if (!target || busy) return;
		setBusy(true);
		setLocalError(null);
		try {
			setProjects(await addProject({ path: target, ...(name.trim() ? { name: name.trim() } : {}), makeDefault }));
			// The new group can already hold history; load it before the rail renders.
			const list = await fetchSessions();
			setSessions(list.sessions);
			setError(null);
			onOpenChange(false);
		} catch (cause) {
			setLocalError(failureText(cause));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>添加工作空间</DialogTitle>
					<DialogDescription>
						该目录下的历史会话会出现在侧栏，新建任务也可以落在这里。
					</DialogDescription>
				</DialogHeader>
				<form
					className="mt-5 space-y-4"
					onSubmit={(event) => {
						event.preventDefault();
						void submit();
					}}
				>
					<label className="block">
						<span className="mb-1.5 block text-[11.5px] text-muted-foreground">目录</span>
						<Input
							autoFocus
							value={path}
							onChange={(event) => choosePath(event.target.value)}
							placeholder="D:\\workspace\\project"
							className="font-mono text-[12px]"
						/>
					</label>
					<label className="block">
						<span className="mb-1.5 block text-[11.5px] text-muted-foreground">名称</span>
						<Input
							value={name}
							maxLength={120}
							onChange={(event) => {
								setNameTouched(true);
								setName(event.target.value);
							}}
							placeholder="留空则使用目录名"
						/>
					</label>
					<label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-foreground/80">
						<Checkbox
							checked={makeDefault}
							onCheckedChange={(checked) => setMakeDefault(checked === true)}
						/>
						设为默认工作空间
					</label>

					{unregistered.length > 0 ? (
						<div>
							<div className="mb-1.5 text-[11.5px] text-muted-foreground">最近使用过的目录</div>
							<div className="max-h-40 space-y-0.5 overflow-y-auto rounded-[10px] bg-secondary/35 p-1">
								{unregistered.slice(0, 6).map((entry) => (
									<button
										key={entry.path}
										type="button"
										onClick={() => choosePath(entry.path)}
										className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left transition-colors hover:bg-secondary"
									>
										<FolderPlus className="size-3.5 shrink-0 text-muted-foreground" />
										<span className="min-w-0 flex-1">
											<span className="block truncate text-[12px] leading-4 text-foreground/85">
												{baseName(entry.path)}
											</span>
											<span className="block truncate font-mono text-[10px] leading-4 text-muted-foreground/65">
												{entry.path}
											</span>
										</span>
										<span className="shrink-0 text-[10px] tabular-nums text-muted-foreground/55">
											{entry.sessionCount} 会话
										</span>
									</button>
								))}
							</div>
						</div>
					) : null}

					{error ? (
						<div className="rounded-lg border border-destructive/20 bg-destructive/[0.05] px-2.5 py-2 text-[11.5px] leading-5 text-destructive-text">
							{error}
						</div>
					) : null}

					<DialogFooter>
						<Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
							取消
						</Button>
						<Button type="submit" disabled={busy || path.trim().length === 0}>
							{busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
							添加
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
