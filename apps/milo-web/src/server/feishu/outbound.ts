// Writing an answer into Feishu while it is still being generated.
//
// Feishu cards can be patched after sending, so the connector sends one card
// when the run starts and rewrites it as text arrives. Patches are throttled:
// one per interval, always carrying the newest full text, so a burst of deltas
// costs one request. When patching is unavailable the caller sends plain text
// per finished message instead (see `sendText`).
import { type CardPhase, streamingCard } from "./card.ts";
import type { FeishuSender } from "./api.ts";

/** Feishu rate-limits card edits; 700ms is under the documented ceiling and reads as live. */
export const FLUSH_INTERVAL_MS = 700;

export type Clock = {
	now(): number;
	setTimeout(handler: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
};

export const systemClock: Clock = {
	now: () => Date.now(),
	setTimeout: (handler, ms) => setTimeout(handler, ms),
	clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export type StreamTarget = {
	chatId: string;
	/** Reply in the thread of the message that asked, so a group stays readable. */
	replyTo?: string;
};

/** One card, from "thinking" to its final state. */
export class StreamCard {
	readonly #sender: FeishuSender;
	readonly #target: StreamTarget;
	readonly #clock: Clock;
	readonly #interval: number;
	#messageId: string | null = null;
	#text = "";
	#phase: CardPhase = "thinking";
	#footer: string | undefined;
	#lastFlushAt = 0;
	#timer: unknown = null;
	#chain: Promise<void> = Promise.resolve();
	#broken = false;

	constructor(sender: FeishuSender, target: StreamTarget, clock: Clock = systemClock, interval = FLUSH_INTERVAL_MS) {
		this.#sender = sender;
		this.#target = target;
		this.#clock = clock;
		this.#interval = interval;
	}

	/** True when the card never got created: the caller should fall back to text. */
	get broken(): boolean {
		return this.#broken;
	}

	get messageId(): string | null {
		return this.#messageId;
	}

	get text(): string {
		return this.#text;
	}

	async start(): Promise<void> {
		const card = streamingCard({ phase: "thinking", text: "" });
		try {
			const sent = this.#target.replyTo
				? await this.#sender.reply(this.#target.replyTo, "interactive", JSON.stringify(card))
				: await this.#sender.create(this.#target.chatId, "interactive", JSON.stringify(card));
			this.#messageId = sent.messageId ?? null;
			this.#lastFlushAt = this.#clock.now();
			this.#broken = this.#messageId === null;
		} catch {
			this.#broken = true;
		}
	}

	/** Add streamed text. Returns at once; the card catches up on the next slot. */
	append(chunk: string): void {
		this.#text += chunk;
		if (this.#phase === "thinking") this.#phase = "answering";
		this.#schedule();
	}

	setFooter(text: string): void {
		this.#footer = text;
		this.#schedule();
	}

	/** Replace the text — used when the final message differs from the streamed one. */
	setText(text: string): void {
		this.#text = text;
		this.#schedule();
	}

	/** Send the terminal state and stop the timer. Safe to call twice. */
	async finish(phase: Exclude<CardPhase, "thinking" | "answering">, footer?: string): Promise<void> {
		this.#phase = phase;
		if (footer !== undefined) this.#footer = footer;
		this.#cancel();
		await this.#flush();
	}

	/** Stop scheduling without a final patch, for a card that is being abandoned. */
	dispose(): void {
		this.#cancel();
	}

	#schedule(): void {
		if (this.#broken || this.#messageId === null || this.#timer !== null) return;
		const wait = Math.max(0, this.#lastFlushAt + this.#interval - this.#clock.now());
		this.#timer = this.#clock.setTimeout(() => {
			this.#timer = null;
			void this.#flush();
		}, wait);
	}

	#cancel(): void {
		if (this.#timer === null) return;
		this.#clock.clearTimeout(this.#timer);
		this.#timer = null;
	}

	async #flush(): Promise<void> {
		if (this.#messageId === null) return;
		const messageId = this.#messageId;
		const content = JSON.stringify(streamingCard({ phase: this.#phase, text: this.#text, footer: this.#footer }));
		this.#lastFlushAt = this.#clock.now();
		this.#chain = this.#chain.then(async () => {
			try {
				await this.#sender.patch(messageId, content);
			} catch {
				// A refused patch is not fatal: the text already reached the chat once,
				// and the final `finish` sends the answer as plain text if it keeps failing.
				this.#broken = true;
			}
		});
		await this.#chain;
	}
}

/** Content for a plain text message, used for commands and as the fallback. */
export function textContent(text: string): string {
	return JSON.stringify({ text });
}

/** Sends text as a normal message; the path every card failure degrades to. */
export async function sendText(sender: FeishuSender, target: StreamTarget, text: string): Promise<void> {
	const content = textContent(text);
	if (target.replyTo) await sender.reply(target.replyTo, "text", content);
	else await sender.create(target.chatId, "text", content);
}

/** Where a card lands: `chatId` for a new message, `replyTo` to stay in the thread. */
export function targetFor(chatId: string, messageId: string | undefined): StreamTarget {
	return messageId ? { chatId, replyTo: messageId } : { chatId };
}
