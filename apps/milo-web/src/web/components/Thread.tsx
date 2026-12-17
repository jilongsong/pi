// The conversation column. Everything sits on the white island and scrolls from
// under the toolbar; the composer below owns the only glass. Follow-to-bottom
// eases toward the newest content while the user stays pinned.
import { ArrowDown, ChevronsUp } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { UiImage, UiMessage } from "../../contract/events.ts";
import { threadWindow, TURNS_PER_PAGE } from "../lib/thread-window.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { AssistantTurn } from "./AssistantTurn.tsx";
import { TreeDialog } from "./TreeDialog.tsx";
import { UserBubble } from "./UserBubble.tsx";

type ToolResult = { text: string; isError: boolean; patch?: string; images: UiImage[] };

/** True when there is anything to scroll at all; a short thread is always "latest". */
function isScrollable(element: HTMLElement): boolean {
	return element.scrollHeight - element.clientHeight > 1;
}

function collectResults(messages: UiMessage[]): Map<string, ToolResult> {
	const results = new Map<string, ToolResult>();
	for (const message of messages) {
		if (message.role !== "toolResult") continue;
		for (const block of message.blocks) {
			if (block.type === "toolResult") {
				results.set(block.toolCallId, {
					text: block.text,
					isError: block.isError,
					images: block.images,
					...(block.patch ? { patch: block.patch } : {}),
				});
			}
		}
	}
	return results;
}

/** One run: a user message, or every assistant/toolResult message that follows it. */
type Turn = { id: string; messages: UiMessage[]; startedAt?: number };

/**
 * The kernel emits one assistant message per model turn, and a tool loop runs
 * several turns per user request. Rendering per message would show one thinking
 * entry and one tool group per turn; grouping them restores one run per request.
 */
function groupTurns(messages: UiMessage[]): Turn[] {
	const turns: Turn[] = [];
	let startedAt: number | undefined;
	for (const message of messages) {
		const last = turns[turns.length - 1];
		if (message.role === "user") {
			startedAt = message.createdAt;
			turns.push({ id: message.id, messages: [message], startedAt });
			continue;
		}
		if (last && last.messages[0]?.role !== "user") last.messages.push(message);
		else turns.push({ id: message.id, messages: [message], startedAt });
	}
	return turns;
}

export function Thread() {
	const messages = useStore((state) => state.messages);
	// The task pill floats over the conversation's top-right; give it a band.
	const task = useStore((state) => state.task);
	const isStreaming = useStore((state) => state.isStreaming);
	const tools = useStore((state) => state.tools);
	const scroller = useRef<HTMLDivElement>(null);
	const pinnedRef = useRef(true);
	const frame = useRef(0);
	const following = useRef(false);
	const [pinned, setPinned] = useState(true);
	const [treeOpen, setTreeOpen] = useState(false);
	// How many older turns the reader asked for on top of the initial window.
	const [revealed, setRevealed] = useState(0);
	const sessionId = useStore((state) => state.sessionId);

	const results = useMemo(() => collectResults(messages), [messages]);
	const turns = useMemo(() => groupTurns(messages), [messages]);
	const lastId = messages[messages.length - 1]?.id;

	// A different session starts at its own recent end, not at the previous
	// session's expansion state.
	useEffect(() => {
		setRevealed(0);
	}, [sessionId]);

	const { visible, hidden: hiddenTurns } = threadWindow(turns, revealed);

	// A delta can add a whole paragraph in one paint. Jumping scrollTop per delta
	// makes the content hop; ease toward the bottom instead. The bottom is
	// recomputed every frame because deltas keep growing the content while the
	// animation runs.
	const follow = useCallback(() => {
		const element = scroller.current;
		if (!element || !pinnedRef.current) return;
		if (frame.current) return;
		following.current = true;

		const step = () => {
			const node = scroller.current;
			if (!node || !pinnedRef.current) {
				following.current = false;
				frame.current = 0;
				return;
			}
			const bottom = node.scrollHeight - node.clientHeight;
			const distance = bottom - node.scrollTop;
			if (Math.abs(distance) <= 1) {
				node.scrollTop = bottom;
				following.current = false;
				frame.current = 0;
				return;
			}
			node.scrollTop += distance * 0.22;
			frame.current = requestAnimationFrame(step);
		};
		frame.current = requestAnimationFrame(step);
	}, []);

	useEffect(() => {
		follow();
	}, [messages, pinned, follow]);

	useEffect(() => {
		const element = scroller.current;
		if (!element) return;
		const unpin = () => {
			// A thread that fits on screen has no "older" content to leave behind.
			if (!isScrollable(element)) return;
			following.current = false;
			if (frame.current) cancelAnimationFrame(frame.current);
			frame.current = 0;
			pinnedRef.current = false;
			setPinned(false);
		};
		const stop = (event: WheelEvent) => {
			if (event.deltaY >= 0) return;
			unpin();
		};
		element.addEventListener("wheel", stop, { passive: true });
		element.addEventListener("touchmove", unpin, { passive: true });
		return () => {
			element.removeEventListener("wheel", stop);
			element.removeEventListener("touchmove", unpin);
			if (frame.current) cancelAnimationFrame(frame.current);
		};
	}, []);

	// Content can shrink under the viewport (a folded group, a wider panel). Re-pin
	// then, so the jump button never outlives the content it was for.
	useEffect(() => {
		const element = scroller.current;
		if (!element) return;
		const observer = new ResizeObserver(() => {
			if (isScrollable(element) || pinnedRef.current) return;
			pinnedRef.current = true;
			setPinned(true);
		});
		observer.observe(element);
		const content = element.firstElementChild;
		if (content) observer.observe(content);
		return () => observer.disconnect();
	}, []);

	const onScroll = useCallback(() => {
		const element = scroller.current;
		if (!element) return;
		if (!isScrollable(element)) {
			pinnedRef.current = true;
			setPinned(true);
			return;
		}
		if (following.current) return;
		const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
		pinnedRef.current = atBottom;
		setPinned(atBottom);
	}, []);

	const jump = (): void => {
		pinnedRef.current = true;
		setPinned(true);
		follow();
	};

	// Expanding above the viewport must not move what the reader is looking at.
	// Keeping the distance to the bottom constant does exactly that: the new turns
	// grow scrollHeight by their own height, and the scroll follows it.
	const anchorBottom = useRef<number | null>(null);
	useLayoutEffect(() => {
		const element = scroller.current;
		if (!element || anchorBottom.current === null) return;
		element.scrollTop = element.scrollHeight - anchorBottom.current;
		anchorBottom.current = null;
	}, [revealed]);

	const revealEarlier = (): void => {
		const element = scroller.current;
		if (element) anchorBottom.current = element.scrollHeight - element.scrollTop;
		setRevealed((value) => value + TURNS_PER_PAGE);
	};

	const openBranch = useCallback(() => setTreeOpen(true), []);

	return (
		<div className="relative flex min-h-0 flex-1 flex-col">
			<div ref={scroller} onScroll={onScroll} className="flex-1 overflow-y-auto">
				<div className={cn("mx-auto w-full max-w-[1040px] px-6 pb-8", task ? "pt-12" : "pt-6")}>
					{hiddenTurns > 0 ? (
						<div className="flex justify-center pb-5">
							<button
								type="button"
								onClick={revealEarlier}
								title={`还有 ${hiddenTurns} 个更早的回合`}
								className="flex h-7 items-center gap-1 rounded-full border border-border px-2.5 text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
							>
								<ChevronsUp className="size-3" />
								显示更早的 {Math.min(hiddenTurns, TURNS_PER_PAGE)} 个回合
							</button>
						</div>
					) : null}
					{visible.map((turn, offset) => {
						const index = hiddenTurns + offset;
						const first = turn.messages[0];
						if (!first) return null;
						if (first.role === "user") {
							return <UserBubble key={turn.id} message={first} onOpenBranch={openBranch} />;
						}
						return (
							<AssistantTurn
								key={turn.id}
								messages={turn.messages}
								results={results}
								tools={tools}
								startedAt={turn.startedAt}
								endedAt={Math.max(...turn.messages.map((message) => message.createdAt))}
								streaming={isStreaming && turn.messages.some((message) => message.id === lastId)}
								canRegenerate={index === turns.length - 1 && !isStreaming}
								onOpenBranch={openBranch}
							/>
						);
					})}
				</div>
			</div>

			<TreeDialog open={treeOpen} onOpenChange={setTreeOpen} />
			{pinned ? null : (
				<button
					type="button"
					onClick={jump}
					className={cn(
						"absolute bottom-3 left-1/2 flex h-7 -translate-x-1/2 items-center gap-1.5 rounded-full",
						"border border-border bg-card px-2.5 text-[12px] text-muted-foreground backdrop-blur-xl",
						"shadow-[0_8px_24px_-12px_rgba(0,0,0,0.3)] transition-colors hover:text-foreground",
						"animate-rise",
					)}
				>
					<ArrowDown className="size-3" />
					回到最新
				</button>
			)}
		</div>
	);
}
