// The conversation column. Everything sits on the light field and scrolls from
// under the session bar; the composer below owns the only glass.
import { ArrowDown } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UiMessage } from "../../contract/events.ts";
import { useStore } from "../store.ts";
import { AssistantTurn } from "./AssistantTurn.tsx";
import { TreeDialog } from "./TreeDialog.tsx";
import { UserBubble } from "./UserBubble.tsx";

type ToolResult = { text: string; isError: boolean; patch?: string };

function collectResults(messages: UiMessage[]): Map<string, ToolResult> {
	const results = new Map<string, ToolResult>();
	for (const message of messages) {
		if (message.role !== "toolResult") continue;
		for (const block of message.blocks) {
			if (block.type === "toolResult") {
				results.set(block.toolCallId, {
					text: block.text,
					isError: block.isError,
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
	const isStreaming = useStore((state) => state.isStreaming);
	const tools = useStore((state) => state.tools);
	const scroller = useRef<HTMLDivElement>(null);
	const pinnedRef = useRef(true);
	const target = useRef(0);
	const frame = useRef(0);
	const following = useRef(false);
	const [pinned, setPinned] = useState(true);
	const [treeOpen, setTreeOpen] = useState(false);

	const results = useMemo(() => collectResults(messages), [messages]);
	const turns = useMemo(() => groupTurns(messages), [messages]);
	const lastId = messages[messages.length - 1]?.id;

	// A delta can add a whole paragraph in one paint. Jumping scrollTop per delta
	// makes the content hop; ease toward the new bottom instead. This is viewport
	// motion only, the text still renders exactly when it arrives.
	const follow = useCallback(() => {
		const element = scroller.current;
		if (!element || !pinnedRef.current) return;
		target.current = element.scrollHeight;
		if (frame.current) return;
		following.current = true;

		const step = () => {
			const node = scroller.current;
			if (!node || !pinnedRef.current) {
				following.current = false;
				frame.current = 0;
				return;
			}
			const distance = target.current - node.scrollTop;
			if (Math.abs(distance) <= 1) {
				node.scrollTop = target.current;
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
		const stop = (event: WheelEvent) => {
			if (event.deltaY >= 0) return;
			following.current = false;
			if (frame.current) cancelAnimationFrame(frame.current);
			frame.current = 0;
			pinnedRef.current = false;
			setPinned(false);
		};
		const stopTouch = () => {
			following.current = false;
			if (frame.current) cancelAnimationFrame(frame.current);
			frame.current = 0;
			pinnedRef.current = false;
			setPinned(false);
		};
		element.addEventListener("wheel", stop, { passive: true });
		element.addEventListener("touchmove", stopTouch, { passive: true });
		return () => {
			element.removeEventListener("wheel", stop);
			element.removeEventListener("touchmove", stopTouch);
			if (frame.current) cancelAnimationFrame(frame.current);
		};
	}, []);

	const onScroll = useCallback(() => {
		if (following.current) return;
		const element = scroller.current;
		if (!element) return;
		const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
		pinnedRef.current = atBottom;
		setPinned(atBottom);
	}, []);

	const jump = (): void => {
		pinnedRef.current = true;
		setPinned(true);
		follow();
	};

	const openBranch = useCallback(() => setTreeOpen(true), []);

	return (
		<div className="relative flex min-h-0 flex-1 flex-col">
			<div
				ref={scroller}
				onScroll={onScroll}
				className="thread-fade flex-1 overflow-y-auto"
			>
				<div className="mx-auto w-full max-w-[820px] px-6 pb-8 pt-6">
					{turns.map((turn, index) => {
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
					className="absolute bottom-3 left-1/2 flex h-7 -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-card px-2.5 text-[12px] text-muted-foreground shadow-[0_8px_24px_-12px_rgba(0,0,0,0.3)] backdrop-blur-xl transition-colors hover:text-foreground"
				>
					<ArrowDown className="size-3" />
					回到最新
				</button>
			)}
		</div>
	);
}
