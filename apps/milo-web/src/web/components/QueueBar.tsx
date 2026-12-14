// What the session is doing besides the visible answer: a retry countdown, a
// compaction, or messages waiting behind the current run. Queue items are
// server state, so a refresh keeps them.
import { Clock3, Layers, ListPlus, X } from "lucide-react";
import { clearQueue } from "../api.ts";
import { useStore } from "../store.ts";

function chip(text: string): string {
	return text.replace(/\s+/g, " ").trim().slice(0, 48) || "(空)";
}

export function QueueBar() {
	const sessionId = useStore((state) => state.sessionId);
	const queue = useStore((state) => state.queue);
	const retry = useStore((state) => state.retry);
	const compaction = useStore((state) => state.compaction);
	const loadCurrent = useStore((state) => state.loadCurrent);
	const setError = useStore((state) => state.setError);
	const total = queue.steering.length + queue.followUp.length;
	if (!retry && !compaction && total === 0) return null;

	const clear = async (): Promise<void> => {
		try {
			loadCurrent(await clearQueue(sessionId));
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	return (
		<div className="animate-rise mb-2 flex flex-wrap items-center gap-1.5 text-[11px] leading-5 text-muted-foreground">
			{compaction ? (
				<span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-secondary/70 px-2 py-0.5">
					<Layers className="size-3 animate-pulse" />
					正在压缩上下文…
				</span>
			) : null}
			{retry ? (
				<span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-secondary/70 px-2 py-0.5 text-running-text">
					<Clock3 className="size-3" />
					自动重试 {retry.attempt}/{retry.maxAttempts} · {Math.max(1, Math.round(retry.delayMs / 1000))}s
					{retry.errorMessage ? <span className="max-w-[220px] truncate opacity-70">· {retry.errorMessage}</span> : null}
				</span>
			) : null}
			{queue.steering.map((text, index) => (
				<span key={`steer-${index}`} className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-secondary/70 px-2 py-0.5">
					<ListPlus className="size-3" />
					插话：{chip(text)}
				</span>
			))}
			{queue.followUp.map((text, index) => (
				<span key={`follow-${index}`} className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-secondary/70 px-2 py-0.5">
					<ListPlus className="size-3" />
					排队：{chip(text)}
				</span>
			))}
			{total > 0 ? (
				<button
					type="button"
					onClick={() => void clear()}
					className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 transition-colors hover:bg-secondary hover:text-foreground"
					title="清空排队的消息"
				>
					<X className="size-3" />
					清空
				</button>
			) : null}
		</div>
	);
}
