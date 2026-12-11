// The composer is the page's anchor: one glass slab in flow under the thread.
// It grows to six lines, keeps IME input safe, and turns send into stop while
// the session is running.
import { AlertCircle, ArrowUp, ListPlus, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { abortTurn, sendPrompt } from "../api.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { ApprovalBar } from "./ApprovalBar.tsx";
import { ContextMeter } from "./ContextMeter.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { QueueBar } from "./QueueBar.tsx";

// Same shape for send and stop; the disabled send stays visible as a grey disc
// instead of fading to nothing (Button's disabled style is 45% of primary).
const ACTION =
	"grid size-8 place-items-center rounded-full transition-[background-color,color,transform,filter] duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/40 active:scale-[0.97] disabled:active:scale-100";

const MAX_HEIGHT = 156;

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
	const input = useRef<HTMLTextAreaElement>(null);
	const [composing, setComposing] = useState(false);
	const [sending, setSending] = useState(false);

	// Height follows content up to six lines; scrolls after that.
	useEffect(() => {
		const element = input.current;
		if (!element) return;
		element.style.height = "auto";
		element.style.height = `${Math.min(element.scrollHeight, MAX_HEIGHT)}px`;
	}, [draft]);

	const submit = async (): Promise<void> => {
		const value = draft.trim();
		if (value.length === 0 || sending || !sessionId) return;
		setSending(true);
		setDraft("");
		try {
			await sendPrompt(sessionId, value, isStreaming ? (steerMode ? "steer" : "followUp") : undefined);
			setError(null);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
			setDraft(value);
		} finally {
			setSending(false);
		}
	};

	const canSend = draft.trim().length > 0 && !sending && sessionId.length > 0;

	return (
		<div className="group/composer relative shrink-0 pb-6 pt-3">
			<div className="relative mx-auto w-full max-w-[820px] px-6">
				<ApprovalBar />
				<QueueBar />
				{connection !== "open" ? (
					<div className="mb-2 flex items-center gap-1.5 text-[11px] leading-5 text-muted-foreground">
						<span className="size-1.5 animate-pulse rounded-full bg-running-text" />
						连接中，正在恢复会话…
					</div>
				) : null}
				{error ? (
					<div className="mb-2 flex items-start gap-1.5 text-[12px] leading-5 text-destructive">
						<AlertCircle className="mt-0.5 size-3.5 shrink-0" />
						<span className="break-words">{error}</span>
					</div>
				) : null}

				<div className="composer-shell rounded-[24px] px-3.5 pb-2 pt-2.5">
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
						onKeyDown={(event) => {
							// Enter during IME composition must not send.
							if (event.key === "Enter" && !event.shiftKey && !composing) {
								event.preventDefault();
								void submit();
							}
						}}
					/>

					<div className="mt-1 flex items-center gap-1.5">
						<ModelPicker />
						<span aria-hidden className="mx-0.5 h-4 w-px bg-border/70" />
						<ContextMeter />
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
										title="停止当前回合"
										onClick={() => void abortTurn(sessionId)}
										className={cn(ACTION, "bg-secondary text-secondary-foreground hover:bg-secondary/70")}
									>
										<Square className="size-3 fill-current" />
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
