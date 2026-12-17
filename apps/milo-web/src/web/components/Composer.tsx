// The composer is the page's anchor: one glass slab in flow under the thread.
// It grows to six lines, keeps IME input safe, and turns send into stop while
// the session is running. Images can be attached by paste, drop, or the picker;
// they travel with the prompt as base64 and the kernel resizes them.
import { AlertCircle, ArrowUp, Info, ListPlus, Loader2, Square, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MAX_PROMPT_IMAGES } from "../../contract/api.ts";
import { abortTurn, fetchSnapshot, sendPrompt } from "../api.ts";
import { type Attachment, promptImagesOf, readImageFiles } from "../lib/attachments.ts";
import { currentBrowserContext } from "../lib/browser-context.ts";
import type { Failure } from "../lib/failure.ts";
import { cn } from "../lib/utils.ts";
import { type Notice, useStore } from "../store.ts";
import { AccessControl } from "./AccessControl.tsx";
import { ApprovalBar } from "./ApprovalBar.tsx";
import { AttachmentButton, AttachmentChips } from "./Attachments.tsx";
import { ContextMeter } from "./ContextMeter.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { QueueBar } from "./QueueBar.tsx";

// Same shape for send and stop; the disabled send stays visible as a grey disc
// instead of fading to nothing (Button's disabled style is 45% of primary).
const ACTION =
	"grid size-8 place-items-center rounded-full transition-[background-color,color,transform,filter] duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/40 active:scale-[0.97] disabled:active:scale-100";

const MAX_HEIGHT = 156;

/** Files dropped or pasted onto the composer, in picker order. */
function filesOf(data: DataTransfer | null): File[] {
	if (!data) return [];
	const files: File[] = [];
	for (const item of data.items) {
		if (item.kind !== "file") continue;
		const file = item.getAsFile();
		if (file) files.push(file);
	}
	return files;
}

export function Composer() {
	const draft = useStore((state) => state.draft);
	const setDraft = useStore((state) => state.setDraft);
	const sessionId = useStore((state) => state.sessionId);
	const isStreaming = useStore((state) => state.isStreaming);
	const steerMode = useStore((state) => state.steerMode);
	const setSteerMode = useStore((state) => state.setSteerMode);
	const connection = useStore((state) => state.connection);
	const error = useStore((state) => state.error);
	const setError = useStore((state) => state.setError);
	const reconnect = useStore((state) => state.reconnect);
	const retryBootstrap = useStore((state) => state.retryBootstrap);
	const notices = useStore((state) => state.notices);
	const pushNotice = useStore((state) => state.pushNotice);
	const models = useStore((state) => state.models);
	const modelId = useStore((state) => state.model);
	const modelProvider = useStore((state) => state.modelProvider);
	const input = useRef<HTMLTextAreaElement>(null);
	const [composing, setComposing] = useState(false);
	const [sending, setSending] = useState(false);
	const [stopping, setStopping] = useState(false);
	const [attachments, setAttachments] = useState<Attachment[]>([]);
	const [dragging, setDragging] = useState(false);

	// Unknown until /models lands; allowing the picker then is better than hiding
	// it, because the kernel downgrades images for a model that cannot take them.
	const supportsImages = models.find((model) => model.id === modelId && model.provider === modelProvider)?.images !== false;

	// Stop feedback ends when the session settles; the timer covers a turn that
	// never reports back, so the button cannot stay stuck on "stopping".
	useEffect(() => {
		if (!isStreaming) setStopping(false);
	}, [isStreaming]);
	useEffect(() => {
		if (!stopping) return;
		const timer = window.setTimeout(() => setStopping(false), 5000);
		return () => window.clearTimeout(timer);
	}, [stopping]);

	const stop = async (): Promise<void> => {
		if (stopping || !sessionId) return;
		setStopping(true);
		try {
			await abortTurn(sessionId);
		} catch (cause) {
			setStopping(false);
			setError(cause);
			// A stale session id (the server restarted, the session was deleted) cannot
			// be aborted; reloading what the page shows is the only way back in sync.
			void fetchSnapshot(sessionId)
				.then((snapshot) => useStore.getState().load(snapshot))
				.catch(() => undefined);
		}
	};

	// Height follows content up to six lines; scrolls after that.
	useEffect(() => {
		const element = input.current;
		if (!element) return;
		element.style.height = "auto";
		element.style.height = `${Math.min(element.scrollHeight, MAX_HEIGHT)}px`;
	}, [draft]);

	const addFiles = async (files: readonly File[]): Promise<void> => {
		const result = await readImageFiles(files, MAX_PROMPT_IMAGES - attachments.length);
		for (const problem of result.problems) pushNotice({ level: "warning", message: problem });
		if (result.attachments.length > 0) setAttachments((current) => [...current, ...result.attachments]);
	};

	const submit = async (): Promise<void> => {
		const value = draft.trim();
		const pending = attachments;
		const images = promptImagesOf(pending);
		if ((value.length === 0 && images.length === 0) || sending || !sessionId) return;
		setSending(true);
		setDraft("");
		setAttachments([]);
		try {
			await sendPrompt(sessionId, {
				text: value,
				...(images.length > 0 ? { images } : {}),
				...(isStreaming ? { streamingBehavior: steerMode ? "steer" : "followUp" } : {}),
				browserContext: currentBrowserContext(),
			});
			setError(null);
		} catch (cause) {
			setError(cause);
			setDraft(value);
			setAttachments(pending);
		} finally {
			setSending(false);
		}
	};

	const canSend = (draft.trim().length > 0 || attachments.length > 0) && !sending && sessionId.length > 0;

	return (
		<div
			className="group/composer relative shrink-0 pb-6 pt-3"
			onDragOver={(event) => {
				if (!event.dataTransfer.types.includes("Files")) return;
				event.preventDefault();
				setDragging(true);
			}}
			onDragLeave={(event) => {
				// Moving between the composer's own children must not clear the hint.
				if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
				setDragging(false);
			}}
			onDrop={(event) => {
				event.preventDefault();
				setDragging(false);
				void addFiles([...(event.dataTransfer?.files ?? [])]);
			}}
		>
			<div className="relative mx-auto w-full max-w-[1040px] px-6">
				<ApprovalBar />
				<QueueBar />
				<ConnectionNotice connection={connection} onRetry={reconnect} />
				{error ? (
					<FailureNotice
						failure={error}
						// Before the first session exists only the bootstrap can help;
						// afterwards the stream and its snapshot are what to restart.
						onRetry={error.retryable ? (sessionId ? reconnect : retryBootstrap) : undefined}
						onDismiss={() => setError(null)}
					/>
				) : null}
				{notices.map((notice) => (
					<NoticeLine key={notice.id} notice={notice} />
				))}

				<div
					className={cn(
						"composer-shell rounded-[24px] px-3.5 pb-2 pt-2.5",
						dragging && "ring-1 ring-primary/50",
					)}
				>
					{attachments.length > 0 ? (
						<div className="flex flex-wrap gap-2 pb-1.5">
							<AttachmentChips
								attachments={attachments}
								onRemove={(key) =>
									setAttachments((current) => current.filter((item) => item.key !== key))
								}
							/>
						</div>
					) : null}
					<textarea
						id="composer-input"
						ref={input}
						rows={1}
						value={draft}
						placeholder="给 Milo 发消息…"
						aria-label="消息"
						className="max-h-[156px] min-h-[26px] w-full resize-none bg-transparent py-1 text-[15px] leading-6 tracking-[-0.004em] outline-none placeholder:text-muted-foreground/80"
						onChange={(event) => setDraft(event.target.value)}
						onCompositionStart={() => setComposing(true)}
						onCompositionEnd={() => setComposing(false)}
						onPaste={(event) => {
							const files = filesOf(event.clipboardData);
							if (!files.some((file) => file.type.startsWith("image/"))) return;
							// A pasted screenshot is an attachment, not text: keep the draft as it is.
							event.preventDefault();
							void addFiles(files);
						}}
						onKeyDown={(event) => {
							// Enter during IME composition must not send.
							if (event.key === "Enter" && !event.shiftKey && !composing) {
								event.preventDefault();
								void submit();
							}
						}}
					/>

					<div className="mt-1 flex items-center gap-1.5">
						<AttachmentButton
							attachments={attachments}
							disabled={!supportsImages}
							onAdded={(added) => setAttachments((current) => [...current, ...added])}
						/>
						<ModelPicker />
						<ContextMeter />
						<AccessControl />
						<div className="ml-auto flex items-center gap-1.5">
							{isStreaming ? (
								<>
									<button
										type="button"
										aria-pressed={steerMode}
										onClick={() => setSteerMode(!steerMode)}
										title={steerMode ? "插话：在当前工具调用后打断" : "排队：等当前回答结束后再发"}
										className="flex h-7 items-center gap-1 rounded-full bg-secondary/70 px-2 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
									>
										<ListPlus className="size-3" />
										{steerMode ? "插话" : "排队"}
									</button>
									<button
										type="button"
										aria-label="停止"
										title={stopping ? "正在停止…" : "停止当前回合"}
										disabled={stopping}
										onClick={() => void stop()}
										className={cn(
											ACTION,
											"bg-secondary text-secondary-foreground hover:bg-secondary/70 disabled:opacity-70",
										)}
									>
										{stopping ? (
											<Loader2 className="size-4 animate-spin" />
										) : (
											<Square className="size-3 fill-current" />
										)}
									</button>
								</>
							) : (
								<button
									type="button"
									aria-label="发送"
									title="Enter 发送 · Shift + Enter 换行"
									disabled={!canSend}
									onClick={() => void submit()}
									className={cn(
										ACTION,
										"bg-primary text-primary-foreground shadow-[0_1px_2px_rgba(0,0,0,0.12)] hover:brightness-110 disabled:bg-secondary disabled:text-muted-foreground/60 disabled:shadow-none disabled:hover:brightness-100",
									)}
								>
									<ArrowUp className="size-4" strokeWidth={2.4} />
								</button>
							)}
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}

/**
 * A reconnect that finishes quickly must not blink a warning: the line appears
 * only after the connection has been down long enough to be worth mentioning.
 */
function ConnectionNotice({
	connection,
	onRetry,
}: {
	connection: "connecting" | "open" | "closed";
	onRetry: () => void;
}) {
	const [visible, setVisible] = useState(false);
	useEffect(() => {
		if (connection === "open") {
			setVisible(false);
			return;
		}
		const timer = window.setTimeout(() => setVisible(true), 800);
		return () => window.clearTimeout(timer);
	}, [connection]);
	if (!visible) return null;
	return (
		<div className="animate-rise mb-2 flex items-center gap-1.5 text-[11px] leading-5 text-muted-foreground">
			<span className="size-1.5 shrink-0 animate-pulse rounded-full bg-running-text" />
			<span className="min-w-0 flex-1">正在重新连接会话，连上后会补齐这段消息。</span>
			<button
				type="button"
				onClick={onRetry}
				className="shrink-0 rounded-full px-1.5 text-[11px] text-foreground/70 transition-colors hover:bg-secondary hover:text-foreground"
			>
				重试
			</button>
		</div>
	);
}

/** A failure with what to do about it; the wording comes from lib/failure.ts. */
function FailureNotice({
	failure,
	onRetry,
	onDismiss,
}: {
	failure: Failure;
	onRetry?: (() => void) | undefined;
	onDismiss: () => void;
}) {
	return (
		<div className="animate-rise mb-2 flex items-start gap-2 rounded-[10px] border border-border/70 bg-secondary/40 px-2.5 py-2">
			<AlertCircle className="mt-0.5 size-3.5 shrink-0 text-destructive-text" />
			<div className="min-w-0 flex-1">
				<p className="text-[12px] font-medium leading-5 text-foreground/90">{failure.title}</p>
				{failure.detail ? (
					<p className="mt-0.5 break-words text-[11.5px] leading-[18px] text-muted-foreground">
						{failure.detail}
					</p>
				) : null}
			</div>
			{onRetry ? (
				<button
					type="button"
					onClick={onRetry}
					className="shrink-0 rounded-full bg-surface px-2 py-1 text-[11px] leading-4 text-foreground/80 shadow-[inset_0_0_0_1px_var(--border)] transition-colors hover:text-foreground"
				>
					重试
				</button>
			) : null}
			<button
				type="button"
				aria-label="关闭提示"
				onClick={onDismiss}
				className="grid size-5 shrink-0 place-items-center rounded-[5px] text-muted-foreground/60 transition-colors hover:bg-secondary hover:text-foreground"
			>
				<X className="size-3" />
			</button>
		</div>
	);
}

/** How long a notice stays: long enough to read twice, short enough not to pile up. */
const NOTICE_MS = 12_000;

/**
 * One line an extension asked the page to show. It dismisses itself; the close
 * button is for when it matters and the user wants it gone now.
 */
function NoticeLine({ notice }: { notice: Notice }) {
	const dismiss = useStore((state) => state.dismissNotice);
	useEffect(() => {
		const timer = window.setTimeout(() => dismiss(notice.id), NOTICE_MS);
		return () => window.clearTimeout(timer);
	}, [dismiss, notice.id]);

	const Icon = notice.level === "error" ? AlertCircle : notice.level === "warning" ? TriangleAlert : Info;
	return (
		<div
			className={cn(
				"animate-rise mb-2 flex items-start gap-1.5 text-[12px] leading-5",
				notice.level === "error" ? "text-destructive-text" : "text-muted-foreground",
			)}
			role="status"
		>
			<Icon className="mt-0.5 size-3.5 shrink-0" />
			<span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{notice.message}</span>
			<button
				type="button"
				aria-label="关闭提示"
				onClick={() => dismiss(notice.id)}
				className="grid size-4 shrink-0 place-items-center rounded-[4px] text-muted-foreground/60 transition-colors hover:bg-secondary hover:text-foreground"
			>
				<X className="size-3" />
			</button>
		</div>
	);
}
