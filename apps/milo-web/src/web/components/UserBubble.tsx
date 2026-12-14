// A user turn: the only glass bubble in the thread, right-aligned. Hovering it
// exposes the operations that rewrite history: edit-and-resend, fork, copy, or
// remove this message from model context without touching the branch.
import { Copy, EyeOff, GitBranch, ListTree, Pencil } from "lucide-react";
import { useState } from "react";
import type { UiMessage } from "../../contract/events.ts";
import { editMessage, omitMessage, sendPrompt } from "../api.ts";
import { currentBrowserContext } from "../lib/browser-context.ts";
import { useSessionActions } from "../lib/useSessionActions.ts";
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
import { Textarea } from "../ui/components/textarea.tsx";

function textOf(message: UiMessage): string {
	return message.blocks.map((block) => (block.type === "text" ? block.text : "")).join("");
}

export function UserBubble({ message, onOpenBranch }: { message: UiMessage; onOpenBranch: () => void }) {
	const text = textOf(message);
	const sessionId = useStore((state) => state.sessionId);
	const isStreaming = useStore((state) => state.isStreaming);
	const loadCurrent = useStore((state) => state.loadCurrent);
	const setError = useStore((state) => state.setError);
	const { fork } = useSessionActions();
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(text);
	const [resend, setResend] = useState(true);
	const [busy, setBusy] = useState(false);
	const entryId = message.entryId;

	const copy = async (): Promise<void> => {
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			// Clipboard is unavailable outside secure contexts.
		}
	};

	const save = async (): Promise<void> => {
		if (!entryId || busy || draft.trim().length === 0) return;
		setBusy(true);
		try {
			loadCurrent(await editMessage(sessionId, entryId, draft, resend));
			if (resend) await sendPrompt(sessionId, draft, undefined, currentBrowserContext());
			setEditing(false);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	const omit = async (): Promise<void> => {
		if (!entryId || busy) return;
		setBusy(true);
		try {
			loadCurrent(await omitMessage(sessionId, entryId));
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<div className="group/user animate-rise mb-7 flex flex-col items-end gap-1">
				<div className="max-w-[76%] whitespace-pre-wrap break-words rounded-[18px] rounded-br-[6px] bg-secondary px-3.5 py-2.5 text-[14px] leading-[22px] tracking-[-0.003em]">
					{text}
				</div>
				<div className="flex items-center gap-0.5 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/user:opacity-100">
					<Button
						type="button"
						variant="ghost"
						size="icon"
						className="size-6 rounded-md text-muted-foreground"
						aria-label="编辑并重发"
						title={entryId ? "编辑并重发" : "这条消息还没有落盘"}
						disabled={!entryId || isStreaming}
						onClick={() => {
							setDraft(text);
							setResend(true);
							setEditing(true);
						}}
					>
						<Pencil className="size-3.5" />
					</Button>
					<Button
						type="button"
						variant="ghost"
						size="icon"
						className="size-6 rounded-md text-muted-foreground"
						aria-label="复制"
						title="复制"
						onClick={() => void copy()}
					>
						<Copy className="size-3.5" />
					</Button>
					<Button
						type="button"
						variant="ghost"
						size="icon"
						className="size-6 rounded-md text-muted-foreground"
						aria-label="查看会话分支"
						title="查看会话分支"
						onClick={onOpenBranch}
					>
						<ListTree className="size-3.5" />
					</Button>
					<Button
						type="button"
						variant="ghost"
						size="icon"
						className="size-6 rounded-md text-muted-foreground"
						aria-label="从这条消息之前分叉"
						title="从这条消息之前分叉"
						disabled={!entryId || isStreaming}
						onClick={() => {
							if (entryId) void fork(sessionId, entryId, "before");
						}}
					>
						<GitBranch className="size-3.5" />
					</Button>
					<Button
						type="button"
						variant="ghost"
						size="icon"
						className="size-6 rounded-md text-muted-foreground"
						aria-label="从模型上下文排除"
						title="从模型上下文排除（不删除分支）"
						disabled={!entryId || isStreaming}
						onClick={() => void omit()}
					>
						<EyeOff className="size-3.5" />
					</Button>
				</div>
			</div>

			<Dialog open={editing} onOpenChange={setEditing}>
				<DialogContent className="max-w-2xl">
					<DialogHeader>
						<DialogTitle>编辑用户消息</DialogTitle>
						<DialogDescription>
							{resend
								? "发送后回到这条消息之前并重新回答，旧分支仍保留在会话树里。"
								: "只改写模型看到的上下文，不重新调用模型；旧分支和界面历史不动。"}
						</DialogDescription>
					</DialogHeader>
					<Textarea
						autoFocus
						value={draft}
						onChange={(event) => setDraft(event.target.value)}
						className="mt-4 min-h-[140px] resize-y text-[14px] leading-[22px]"
					/>
					<label className="mt-3 flex items-center gap-2 text-[12px] text-muted-foreground">
						<input
							type="checkbox"
							checked={resend}
							onChange={(event) => setResend(event.target.checked)}
							className="size-3.5 accent-[var(--primary)]"
						/>
						重发并创建新分支
					</label>
					<DialogFooter>
						<Button type="button" variant="ghost" onClick={() => setEditing(false)}>
							取消
						</Button>
						<Button type="button" disabled={busy || draft.trim().length === 0} onClick={() => void save()}>
							保存
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
