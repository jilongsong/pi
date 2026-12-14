// A user turn: the only glass bubble in the thread, right-aligned. Hovering it
// exposes the operations that rewrite history: edit-and-resend, fork, copy, or
// remove this message from model context without touching the branch.
import { Copy, EyeOff, GitBranch, ListTree, Loader2, Pencil } from "lucide-react";
import { useState } from "react";
import type { UiBlock, UiImage, UiMessage } from "../../contract/events.ts";
import { editMessage, omitMessage, sendPrompt } from "../api.ts";
import { type Attachment, imageSource, messageAttachments, promptImagesOf } from "../lib/attachments.ts";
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
import { AttachmentButton, AttachmentChips } from "./Attachments.tsx";

function textOf(message: UiMessage): string {
	return message.blocks.map((block) => (block.type === "text" ? block.text : "")).join("");
}

export function UserBubble({ message, onOpenBranch }: { message: UiMessage; onOpenBranch: () => void }) {
	const text = textOf(message);
	const images = message.blocks.filter(
		(block): block is Extract<UiBlock, { type: "image" }> => block.type === "image",
	);
	const sessionId = useStore((state) => state.sessionId);
	const isStreaming = useStore((state) => state.isStreaming);
	const loadCurrent = useStore((state) => state.loadCurrent);
	const setError = useStore((state) => state.setError);
	const pushNotice = useStore((state) => state.pushNotice);
	const { fork } = useSessionActions();
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(text);
	const [resend, setResend] = useState(true);
	const [busy, setBusy] = useState(false);
	/** The message's images while editing: kept, removed, or replaced. */
	const [attachments, setAttachments] = useState<Attachment[]>([]);
	const [loadingAttachments, setLoadingAttachments] = useState(false);
	/** The image shown enlarged; inline bytes and transcript URLs both work in a dialog. */
	const [preview, setPreview] = useState<UiImage | null>(null);
	const entryId = message.entryId;

	const copy = async (): Promise<void> => {
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			// Clipboard is unavailable outside secure contexts.
		}
	};

	/**
	 * Open the editor with the message's current images. A reloaded message only
	 * has transcript references, so this is where their bytes are fetched.
	 */
	const openEditor = (): void => {
		setDraft(text);
		setResend(true);
		setAttachments([]);
		setEditing(true);
		setLoadingAttachments(true);
		void messageAttachments(sessionId, message.blocks)
			.then((result) => {
				for (const problem of result.problems) pushNotice({ level: "warning", message: problem });
				setAttachments(result.attachments);
			})
			.catch(() => undefined)
			.finally(() => setLoadingAttachments(false));
	};

	const save = async (): Promise<void> => {
		const images = promptImagesOf(attachments);
		if (!entryId || busy || loadingAttachments || (draft.trim().length === 0 && images.length === 0)) return;
		setBusy(true);
		try {
			loadCurrent(await editMessage(sessionId, entryId, draft, resend, images));
			if (resend) {
				await sendPrompt(sessionId, {
					text: draft,
					...(images.length > 0 ? { images } : {}),
					browserContext: currentBrowserContext(),
				});
			}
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
				<div className="max-w-[76%] break-words rounded-[18px] rounded-br-[6px] bg-secondary px-3.5 py-2.5 text-[14px] leading-[22px] tracking-[-0.003em]">
					{images.length > 0 ? (
						<div className="mb-2 flex flex-wrap gap-1.5">
							{images.map((block, index) => (
								<button
									key={`${block.image.mimeType}:${index}`}
									type="button"
									title="查看大图"
									onClick={() => setPreview(block.image)}
									className="block cursor-zoom-in rounded-[10px] focus-visible:ring-[3px] focus-visible:ring-ring/40"
								>
									<img
										src={imageSource(sessionId, block.image)}
										alt={`图片 ${index + 1}`}
										className="max-h-[200px] max-w-[300px] rounded-[10px] bg-background/40 object-contain"
									/>
								</button>
							))}
						</div>
					) : null}
					{text ? <span className="whitespace-pre-wrap">{text}</span> : null}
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
						onClick={openEditor}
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

			<Dialog open={preview !== null} onOpenChange={(open) => (open ? undefined : setPreview(null))}>
				<DialogContent containerClassName="w-auto max-w-[min(92vw,1100px)]" className="p-3">
					<DialogTitle className="sr-only">图片预览</DialogTitle>
					{preview ? (
						<img
							src={imageSource(sessionId, preview)}
							alt="图片预览"
							className="max-h-[82vh] w-auto rounded-[8px] object-contain"
						/>
					) : null}
				</DialogContent>
			</Dialog>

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
					<div className="mt-4 flex flex-wrap items-center gap-2">
						{loadingAttachments ? (
							<div className="grid size-8 place-items-center text-muted-foreground">
								<Loader2 className="size-3.5 animate-spin" />
							</div>
						) : (
							<AttachmentButton
								attachments={attachments}
								onAdded={(added) => setAttachments((current) => [...current, ...added])}
							/>
						)}
						<AttachmentChips
							attachments={attachments}
							onRemove={(key) => setAttachments((current) => current.filter((item) => item.key !== key))}
						/>
					</div>
					<Textarea
						autoFocus
						value={draft}
						onChange={(event) => setDraft(event.target.value)}
						className="mt-2 min-h-[140px] resize-y text-[14px] leading-[22px]"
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
						<Button
							type="button"
							disabled={
								busy ||
								loadingAttachments ||
								(draft.trim().length === 0 && attachments.length === 0)
							}
							onClick={() => void save()}
						>
							保存
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
