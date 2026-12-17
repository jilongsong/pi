// What an incoming Feishu message means, decided without touching the network.
//
// Everything here is pure: the connector hands over the stripped-down event, gets
// back "ignore because …", a command, or the prompt text. That keeps the rules
// (bot's own echoes, @ mentions, slash commands) testable offline.
import type { FeishuGroupPolicy } from "../../contract/feishu.ts";

export type MentionInfo = { key: string; openId?: string; name?: string };

/** The parts of `im.message.receive_v1` this connector uses. */
export type InboundMessage = {
	eventId: string;
	messageId: string;
	chatId: string;
	chatType: "p2p" | "group";
	chatName?: string;
	/** `om_…` of the root message when the event belongs to a reply chain. */
	threadId?: string;
	senderOpenId: string;
	/** Feishu marks messages posted by apps; the connector answers only to people. */
	senderType?: string;
	/** Raw text, with `@_user_1` style placeholders still in place. */
	text: string;
	mentions: MentionInfo[];
	/** `text`, `image`, `file`, `post`, `media`, … — decides what can be attached. */
	messageType: string;
	/** Feishu image keys, in the order they appeared. */
	imageKeys: string[];
	/** Attached files (`file`/`media` messages); Feishu keeps the bytes behind the key. */
	files: { key: string; name: string }[];
	createTime?: number;
};

export type InboundDecision =
	| { kind: "ignore"; reason: string }
	| { kind: "command"; command: Command; text: string }
	| { kind: "prompt"; text: string };

export type Command =
	| { name: "new" }
	| { name: "stop" }
	| { name: "status" }
	| { name: "help" }
	| { name: "unknown"; token: string };

/** One chat drives one session; a reply chain inside a group drives its own. */
export function bindingKey(chatId: string, threadId?: string): string {
	return threadId ? `chat:${chatId}:thread:${threadId}` : `chat:${chatId}`;
}

/**
 * Feishu writes a mention as `@_user_1` in the text and lists it in `mentions`.
 * Dropping the placeholder keeps the prompt free of tokens the model cannot use.
 */
export function stripMentions(text: string, mentions: readonly MentionInfo[]): string {
	let result = text;
	for (const mention of mentions) result = result.split(mention.key).join("");
	return result.replace(/[ \t]{2,}/g, " ").trim();
}

/** The bot was addressed by open id, not by name: names are not stable. */
export function mentionsBot(mentions: readonly MentionInfo[], botOpenId: string | undefined): boolean {
	if (!botOpenId) return mentions.length > 0;
	return mentions.some((mention) => mention.openId === botOpenId);
}

const COMMANDS: Record<string, Command["name"]> = {
	"/new": "new",
	"/stop": "stop",
	"/status": "status",
	"/help": "help",
};

/** A slash command is the whole message; anything after it is not a prompt. */
export function parseCommand(text: string): Command | null {
	const trimmed = text.trim();
	if (!trimmed.startsWith("/")) return null;
	const token = trimmed.split(/\s+/)[0]?.toLowerCase() ?? "";
	const name = COMMANDS[token];
	if (name === "new") return { name: "new" };
	if (name === "stop") return { name: "stop" };
	if (name === "status") return { name: "status" };
	if (name === "help") return { name: "help" };
	return { name: "unknown", token };
}

/**
 * Feishu retries an event up to three times when the handler is slow, so the same
 * `event_id` can arrive again. Ids are kept for a window, not forever: the set is
 * bounded, and a retry always lands within seconds.
 */
export class Dedupe {
	readonly #seen = new Map<string, number>();
	readonly #windowMs: number;
	readonly #limit: number;

	constructor(windowMs = 10 * 60_000, limit = 1_000) {
		this.#windowMs = windowMs;
		this.#limit = limit;
	}

	/** True the first time an id is seen; false for a retry inside the window. */
	first(id: string, now = Date.now()): boolean {
		const seenAt = this.#seen.get(id);
		if (seenAt !== undefined && now - seenAt < this.#windowMs) return false;
		this.#seen.delete(id);
		this.#seen.set(id, now);
		if (this.#seen.size > this.#limit) {
			const oldest = this.#seen.keys().next();
			if (!oldest.done) this.#seen.delete(oldest.value);
		}
		return true;
	}

	get size(): number {
		return this.#seen.size;
	}
}

/** Decide what to do with one message. The connector calls this before any I/O. */
export function decideInbound(
	message: InboundMessage,
	options: { botOpenId?: string; groupPolicy: FeishuGroupPolicy },
): InboundDecision {
	if (message.senderType === "app") return { kind: "ignore", reason: "来自应用的消息" };
	if (options.botOpenId && message.senderOpenId === options.botOpenId) return { kind: "ignore", reason: "机器人自己发的" };
	if (message.chatType === "group" && options.groupPolicy === "mention" && !mentionsBot(message.mentions, options.botOpenId)) {
		return { kind: "ignore", reason: "群里没有 @ 机器人" };
	}
	const text = stripMentions(message.text, message.mentions);
	const hasAttachment = message.imageKeys.length > 0 || message.files.length > 0;
	if (text.length === 0 && !hasAttachment) return { kind: "ignore", reason: "空消息" };
	const command = parseCommand(text);
	if (command) return { kind: "command", command, text };
	return { kind: "prompt", text };
}

/** A card button that belongs to this connector, already checked. */
export type CardAction = {
	approvalId: string;
	sessionId: string;
	decision: "once" | "session" | "always" | "deny";
	chatId?: string;
	messageId?: string;
	operatorOpenId?: string;
	eventId?: string;
};

/** Wire input: every field is checked because Feishu, not TypeScript, produced it. */
type Json = Record<string, unknown>;

function objectOf(value: unknown): Json | null {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
}

function stringOf(value: unknown): string | undefined {
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** v2 events arrive as `{ header, event }`; the dispatcher may already unwrap `event`. */
function bodyOf(raw: unknown): Json | null {
	const root = objectOf(raw);
	if (!root) return null;
	return objectOf(root.event) ?? root;
}

function mentionListOf(value: unknown): MentionInfo[] {
	if (!Array.isArray(value)) return [];
	const mentions: MentionInfo[] = [];
	for (const entry of value) {
		const mention = objectOf(entry);
		const key = stringOf(mention?.key);
		if (!key) continue;
		mentions.push({
			key,
			...(stringOf(mention?.name) ? { name: String(mention?.name) } : {}),
			...(stringOf(objectOf(mention?.id)?.open_id) ? { openId: stringOf(objectOf(mention?.id)?.open_id) } : {}),
		});
	}
	return mentions;
}

function contentOf(message: Json | null): Json | null {
	const body = objectOf(message?.body);
	const raw = stringOf(body?.content) ?? stringOf(message?.content);
	if (!raw) return null;
	try {
		return objectOf(JSON.parse(raw));
	} catch {
		return null;
	}
}

/**
 * Text of a message. `post` (rich text) nests paragraphs of runs, and a locale
 * wrapper (`zh_cn`/`en_us`) may hold them; both are flattened here.
 */
function textOf(message: Json | null): string {
	const content = contentOf(message);
	if (!content) return "";
	const direct = stringOf(content.text);
	if (direct) return direct;
	const localized = objectOf(content.zh_cn) ?? objectOf(content.en_us) ?? content;
	const paragraphs = localized.content;
	if (!Array.isArray(paragraphs)) return "";
	const lines: string[] = [];
	for (const paragraph of paragraphs) {
		if (!Array.isArray(paragraph)) continue;
		const parts: string[] = [];
		for (const run of paragraph) {
			const text = stringOf(objectOf(run)?.text);
			if (text) parts.push(text);
		}
		if (parts.length > 0) lines.push(parts.join(""));
	}
	return lines.join("\n").trim();
}

/** Image keys anywhere in a message: `image` messages, rich text runs, and `media`. */
function imageKeysOf(message: Json | null, content: Json | null): string[] {
	const keys: string[] = [];
	const single = stringOf(content?.image_key);
	if (single) keys.push(single);
	const paragraphs = (objectOf(content?.zh_cn) ?? objectOf(content?.en_us) ?? content)?.content;
	if (Array.isArray(paragraphs)) {
		for (const paragraph of paragraphs) {
			if (!Array.isArray(paragraph)) continue;
			for (const run of paragraph) {
				const key = stringOf(objectOf(run)?.image_key);
				if (key) keys.push(key);
			}
		}
	}
	const mediaKey = message?.message_type === "media" ? stringOf(content?.image_key) : undefined;
	if (mediaKey && !keys.includes(mediaKey)) keys.push(mediaKey);
	return keys;
}

function filesOf(content: Json | null): { key: string; name: string }[] {
	const key = stringOf(content?.file_key);
	if (!key) return [];
	return [{ key, name: stringOf(content?.file_name) ?? key }];
}

/** One `im.message.receive_v1` payload as the connector needs it, or null. */
export function readMessageEvent(raw: unknown): InboundMessage | null {
	const root = objectOf(raw);
	const event = bodyOf(raw);
	const message = objectOf(event?.message);
	const sender = objectOf(event?.sender);
	if (!event || !message) return null;
	const chatId = stringOf(message.chat_id);
	const messageId = stringOf(message.message_id);
	const senderOpenId = stringOf(sender?.sender_id && objectOf(sender.sender_id)?.open_id);
	if (!chatId || !messageId) return null;
	const threadId = stringOf(message.thread_id) ?? stringOf(message.root_id);
	const chatType = message.chat_type === "group" ? "group" : "p2p";
	const content = contentOf(message);
	const eventId =
		stringOf(event.event_id) ??
		stringOf(root?.event_id) ??
		stringOf(objectOf(root?.header)?.event_id) ??
		`${messageId}:${stringOf(message.create_time) ?? ""}`;
	const created = Number(stringOf(message.create_time) ?? "");
	return {
		eventId,
		messageId,
		chatId,
		chatType,
		...(stringOf(message.chat_name) ? { chatName: stringOf(message.chat_name) } : {}),
		...(threadId ? { threadId } : {}),
		senderOpenId: senderOpenId ?? "",
		...(stringOf(sender?.sender_type) ? { senderType: stringOf(sender?.sender_type) } : {}),
		text: textOf(message),
		mentions: mentionListOf(message.mentions),
		messageType: stringOf(message.message_type) ?? "text",
		imageKeys: imageKeysOf(message, content),
		files: filesOf(content),
		...(Number.isFinite(created) ? { createTime: created } : {}),
	};
}

/** One card button press, or null when it is not a Milo approval button. */
export function readCardAction(raw: unknown): CardAction | null {
	const event = bodyOf(raw);
	const action = objectOf(event?.action);
	const value = objectOf(action?.value);
	if (!value || value.kind !== "milo_approval") return null;
	const approvalId = stringOf(value.approvalId);
	const sessionId = stringOf(value.sessionId);
	const decision = value.decision;
	if (!approvalId || !sessionId) return null;
	if (decision !== "once" && decision !== "session" && decision !== "always" && decision !== "deny") return null;
	const context = objectOf(event?.context);
	const operator = objectOf(event?.operator);
	return {
		approvalId,
		sessionId,
		decision,
		...(stringOf(context?.open_chat_id) ? { chatId: stringOf(context?.open_chat_id) } : {}),
		...(stringOf(context?.open_message_id) ? { messageId: stringOf(context?.open_message_id) } : {}),
		...(stringOf(operator?.open_id) ? { operatorOpenId: stringOf(operator?.open_id) } : {}),
		...(stringOf(event?.event_id) ? { eventId: stringOf(event?.event_id) } : {}),
	};
}
