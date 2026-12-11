// The session tree. Editing a message leaves the old branch in the file; this
// is where the user can see it and switch back without losing either path.
import { Bot, FileText, GitBranch, User, Wrench } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { TreeNode } from "../../contract/api.ts";
import { fetchTree, navigateTree } from "../api.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { Button } from "../ui/components/button.tsx";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../ui/components/dialog.tsx";

function iconFor(node: TreeNode) {
	if (node.role === "user") return User;
	if (node.role === "assistant") return Bot;
	if (node.role === "toolResult") return Wrench;
	return FileText;
}

function timeOf(value: number): string {
	return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function TreeDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
	const sessionId = useStore((state) => state.sessionId);
	const isStreaming = useStore((state) => state.isStreaming);
	const loadCurrent = useStore((state) => state.loadCurrent);
	const setError = useStore((state) => state.setError);
	const [nodes, setNodes] = useState<TreeNode[]>([]);
	const [summarize, setSummarize] = useState(false);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (!open || !sessionId) return;
		let cancelled = false;
		void fetchTree(sessionId)
			.then((response) => {
				if (!cancelled) setNodes(response.nodes);
			})
			.catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)));
		return () => {
			cancelled = true;
		};
	}, [open, sessionId, setError]);

	const depths = useMemo(() => {
		const map = new Map<string, number>();
		for (const node of nodes) {
			const depth = node.parentId ? (map.get(node.parentId) ?? 0) + 1 : 0;
			map.set(node.id, depth);
		}
		return map;
	}, [nodes]);

	const jump = async (node: TreeNode): Promise<void> => {
		if (busy || !sessionId) return;
		setBusy(true);
		try {
			loadCurrent(await navigateTree(sessionId, node.id, summarize));
			onOpenChange(false);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-w-2xl p-0">
				<div className="px-6 pt-6">
					<DialogHeader>
						<DialogTitle className="flex items-center gap-2">
							<GitBranch className="size-4 text-muted-foreground" />
							会话分支
						</DialogTitle>
						<DialogDescription>
							选择一个节点切换当前分支。用户消息会回到编辑前的状态，旧分支不会删除。
						</DialogDescription>
					</DialogHeader>
				</div>

				<div className="mt-4 max-h-[58vh] overflow-y-auto border-y border-border/70">
					{nodes.length === 0 ? (
						<div className="px-6 py-8 text-center text-[13px] text-muted-foreground">这个会话还没有分支。</div>
					) : (
						nodes.map((node) => {
							const Icon = iconFor(node);
							const depth = depths.get(node.id) ?? 0;
							return (
								<button
									key={node.id}
									type="button"
									disabled={busy || isStreaming}
									onClick={() => void jump(node)}
									style={{ paddingLeft: 20 + depth * 16 }}
									className={cn(
										"flex w-full items-start gap-2.5 border-b border-border/50 py-2.5 pr-4 text-left transition-colors last:border-0 hover:bg-selected-hover disabled:opacity-50",
										node.active && "bg-selected",
										!node.onActiveBranch && "opacity-55",
									)}
								>
									<Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
									<span className="min-w-0 flex-1">
										<span className="block whitespace-pre-wrap break-words text-[13px] leading-5">
											{node.text}
										</span>
										<span className="mt-0.5 flex items-center gap-2 text-[10.5px] leading-4 text-muted-foreground">
											<span>{timeOf(node.createdAt)}</span>
											{node.label ? <span className="rounded bg-secondary px-1.5">{node.label}</span> : null}
											{node.active ? <span className="text-primary">当前</span> : null}
											{node.childCount > 1 ? <span>{node.childCount} 个分支</span> : null}
										</span>
									</span>
								</button>
							);
						})
					)}
				</div>

				<div className="flex items-center justify-between gap-3 px-6 py-4">
					<label className="flex items-center gap-2 text-[12px] text-muted-foreground">
						<input
							type="checkbox"
							checked={summarize}
							onChange={(event) => setSummarize(event.target.checked)}
							className="size-3.5 accent-[var(--primary)]"
						/>
						离开的分支生成摘要
					</label>
					<DialogFooter className="mt-0">
						<Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
							关闭
						</Button>
					</DialogFooter>
				</div>
			</DialogContent>
		</Dialog>
	);
}
