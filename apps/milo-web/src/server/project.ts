// Turns AgentSession events into the page's event shape.
//
// Three rules here:
// - Message ids are assigned by this projector (the kernel's messages have no
//   page id), and a running turn owns exactly one streaming message, so a
//   single `current` id is enough to attribute deltas. The kernel now reports
//   the session entry id on `message_end`, which is what edit/fork use.
// - System messages never cross to the page: they carry the whole prompt and
//   would bloat every snapshot. Image bytes follow the same rule: a snapshot
//   references the transcript entry, only the turn that just streamed inlines
//   them, and the server keeps the bytes for the page's attachment route.
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { UiBlock, UiEvent, UiMessage } from "../contract/events.ts";

type LooseMessage = {
	role?: unknown;
	content?: unknown;
	display?: unknown;
	timestamp?: unknown;
	toolCallId?: unknown;
	isError?: unknown;
	errorMessage?: unknown;
	stopReason?: unknown;
	details?: unknown;
};

/** A diff is useful evidence, not a transcript: keep a snapshot from carrying megabytes. */
const MAX_PATCH_CHARS = 20_000;

/** The unified patch a file-changing tool recorded, if any. */
function readPatch(details: unknown): string | undefined {
	if (!details || typeof details !== "object") return undefined;
	const patch = (details as { patch?: unknown }).patch;
	if (typeof patch !== "string" || patch.length === 0) return undefined;
	return patch.length > MAX_PATCH_CHARS ? `${patch.slice(0, MAX_PATCH_CHARS)}\n…` : patch;
}

/** Base64 image bytes kept for the page's attachment route, keyed by `<entryId>:<contentIndex>`. */
export type StoredImage = { data: string; mimeType: string };

/**
 * Where an image block gets its bytes.
 * - `live`: the turn that just streamed carries them, so the sender sees its own
 *   upload without a second request.
 * - `history`: a snapshot only references the transcript entry; inline base64
 *   would make every reload and every new subscriber pay for the images.
 * - `placeholder`: one line of text, for tool output shown as a log line.
 */
export type ImageProjection =
	| { kind: "live" }
	| { kind: "history"; images: Map<string, StoredImage> }
	| { kind: "placeholder" };

export const IMAGE_PLACEHOLDER = "[图片]";

function mimeTypeOf(value: unknown): string {
	return typeof value === "string" && value.startsWith("image/") ? value : "image/png";
}

function toBlocks(content: unknown, images: ImageProjection, entryId?: string): UiBlock[] {
	if (typeof content === "string") return content.length > 0 ? [{ type: "text", text: content }] : [];
	if (!Array.isArray(content)) return [];
	const blocks: UiBlock[] = [];
	for (const [index, part] of content.entries()) {
		if (!part || typeof part !== "object") continue;
		const record = part as Record<string, unknown>;
		switch (record.type) {
			case "text":
				blocks.push({ type: "text", text: String(record.text ?? "") });
				break;
			case "thinking":
				blocks.push({ type: "thinking", text: String(record.thinking ?? "") });
				break;
			case "toolCall":
				blocks.push({
					type: "toolCall",
					id: String(record.id ?? ""),
					name: String(record.name ?? ""),
					args: record.arguments,
				});
				break;
			case "image": {
				const mimeType = mimeTypeOf(record.mimeType);
				const data = typeof record.data === "string" ? record.data : "";
				if (images.kind === "live" && data.length > 0) {
					blocks.push({ type: "image", image: { source: "inline", mimeType, data } });
					break;
				}
				if (images.kind === "history" && data.length > 0 && entryId) {
					images.images.set(`${entryId}:${index}`, { data, mimeType });
					blocks.push({ type: "image", image: { source: "transcript", mimeType, entryId, index } });
					break;
				}
				blocks.push({ type: "text", text: IMAGE_PLACEHOLDER });
				break;
			}
			default:
				break;
		}
	}
	return blocks;
}

function textOf(blocks: UiBlock[]): string {
	return blocks
		.filter((block): block is Extract<UiBlock, { type: "text" }> => block.type === "text")
		.map((block) => block.text)
		.join("\n")
		.trim();
}

/** First non-empty user text: the sidebar title for a session that has no name. */
export function firstUserText(messages: UiMessage[]): string | null {
	for (const message of messages) {
		if (message.role !== "user") continue;
		const text = textOf(message.blocks);
		if (text.length > 0) return text;
	}
	return null;
}

export function toUiMessage(
	id: string,
	message: unknown,
	images: ImageProjection,
	options: { createdAt?: number; entryId?: string } = {},
): UiMessage | null {
	const record = (message ?? {}) as LooseMessage;
	const role = typeof record.role === "string" ? record.role : "system";
	if (role === "system") return null;
	// Extension messages can be context-only; render only the ones that asked to
	// be displayed.
	if (role === "custom" && record.display === false) return null;

	// History uses the session entry time: it is when the message was written, while
	// an assistant message's own timestamp is when its request started.
	const entryId = options.entryId;
	const createdAt =
		options.createdAt ?? (typeof record.timestamp === "number" ? record.timestamp : Date.now());

	if (role === "toolResult") {
		// A tool result can carry images (a screenshot, a chart). They follow the
		// same projection as a user message's: inline for the live turn, a
		// transcript reference after a reload, so the snapshot stays small.
		const content = toBlocks(record.content, images, entryId);
		const attached = content.flatMap((block) => (block.type === "image" ? [block.image] : []));
		const patch = readPatch(record.details);
		return {
			id,
			...(entryId ? { entryId } : {}),
			role: "toolResult",
			blocks: [
				{
					type: "toolResult",
					toolCallId: String(record.toolCallId ?? ""),
					isError: Boolean(record.isError),
					text: textOf(content),
					images: attached,
					...(patch ? { patch } : {}),
				},
			],
			createdAt,
		};
	}

	// A failed turn still emits a message with empty content and the reason in
	// errorMessage. Without this the page would show a blank bubble.
	const error =
		typeof record.errorMessage === "string" && record.errorMessage.length > 0
			? formatError(record.errorMessage)
			: undefined;
	// A stopped turn carries an error message too; the page shows it as "已停止".
	const aborted = record.stopReason === "aborted";

	return {
		id,
		...(entryId ? { entryId } : {}),
		role: role === "user" || role === "assistant" ? role : "system",
		blocks: toBlocks(record.content, images, entryId),
		createdAt,
		...(error ? { error } : {}),
		...(aborted ? { aborted } : {}),
	};
}

/** `401: {"message":"..."}` reads badly in a bubble; keep the status and the message. */
function formatError(raw: string): string {
	const match = /^(\d{3}):\s*(\{[\s\S]*\})$/.exec(raw);
	if (!match) return raw;
	try {
		const body = JSON.parse(match[2] ?? "") as { message?: unknown };
		if (typeof body.message === "string" && body.message.length > 0) {
			// The provider appends a request id that only matters in provider support threads.
			const message = body.message.replace(/\s*\(request_id:[^)]*\)/g, "").trim();
			return `${match[1]} ${message}`;
		}
	} catch {
		// Not JSON after all: show what we got.
	}
	return raw;
}

function summarizeResult(result: unknown): string {
	if (!result || typeof result !== "object") return "";
	const record = result as Record<string, unknown>;
	const blocks = toBlocks(record.content, { kind: "placeholder" });
	return textOf(blocks).split("\n")[0]?.slice(0, 160) ?? "";
}

/** Text carried by a tool's partial update: content blocks first, then a bash-style output field. */
function partialText(partial: unknown): string {
	if (!partial || typeof partial !== "object") return "";
	const record = partial as { content?: unknown; details?: unknown };
	const text = textOf(toBlocks(record.content, { kind: "placeholder" }));
	if (text.length > 0) return text;
	if (record.details && typeof record.details === "object") {
		const output = (record.details as { output?: unknown }).output;
		if (typeof output === "string") return output;
	}
	return "";
}

export class EventProjector {
	#seq = 0;
	#current: string | null = null;
	readonly #sessionId: string;

	constructor(sessionId = "") {
		this.#sessionId = sessionId;
	}

	project(event: AgentSessionEvent): UiEvent[] {
		switch (event.type) {
			case "message_start": {
				const id = `m${++this.#seq}`;
				const message = toUiMessage(id, event.message, { kind: "live" });
				if (!message) return [];
				this.#current = id;
				return [{ kind: "message", message }];
			}
			case "message_update": {
				const delta = event.assistantMessageEvent;
				const messageId = this.#current;
				if (!messageId) return [];
				if (delta.type === "text_delta") {
					return [{ kind: "delta", messageId, contentIndex: delta.contentIndex, channel: "text", delta: delta.delta }];
				}
				if (delta.type === "thinking_delta") {
					return [
						{
							kind: "delta",
							messageId,
							contentIndex: delta.contentIndex,
							channel: "thinking",
							delta: delta.delta,
						},
					];
				}
				return [];
			}
			case "message_end": {
				const id = this.#current ?? `m${++this.#seq}`;
				this.#current = null;
				const message = toUiMessage(id, event.message, { kind: "live" }, { entryId: event.entryId });
				return message ? [{ kind: "message_end", message }] : [];
			}
			case "tool_execution_start":
				return [{ kind: "tool_start", toolCallId: event.toolCallId, toolName: event.toolName, args: event.args }];
			case "tool_execution_update": {
				const output = partialText(event.partialResult);
				if (output.length === 0) return [];
				return [
					{
						kind: "tool_update",
						toolCallId: event.toolCallId,
						toolName: event.toolName,
						// The bash tool sends the whole snapshot, not a delta.
						text: output,
						mode: "replace",
					},
				];
			}
			case "tool_execution_end": {
				const result = event.result as { details?: unknown } | null | undefined;
				const patch = readPatch(result?.details);
				return [
					{
						kind: "tool_end",
						toolCallId: event.toolCallId,
						toolName: event.toolName,
						isError: event.isError,
						durationMs: event.durationMs,
						summary: summarizeResult(event.result),
						...(patch ? { patch } : {}),
					},
				];
			}
			case "bash_execution_update":
				// A user-initiated `!` command has no tool call id; the id is present when
				// a session-executed bash command streams.
				return event.delta.length > 0
					? [{ kind: "tool_update", toolCallId: event.id ?? "", toolName: "bash", text: event.delta, mode: "append" }]
					: [];
			case "agent_start":
				return [{ kind: "status", isStreaming: true, startedAt: Date.now() }];
			case "agent_settled":
				// `agent_end` is only one low-level run; retries and queued messages may
				// follow. Settlement is the point where the session is actually idle.
				return [{ kind: "status", isStreaming: false }];
			case "queue_update":
				return [
					{
						kind: "queue",
						steering: [...event.steering],
						followUp: [...event.followUp],
					},
				];
			case "auto_retry_start":
				return [
					{
						kind: "retry",
						retry: {
							attempt: event.attempt,
							maxAttempts: event.maxAttempts,
							delayMs: event.delayMs,
							errorMessage: event.errorMessage,
						},
					},
				];
			case "auto_retry_end":
				return [{ kind: "retry", retry: null }];
			case "compaction_start":
				return [
					{
						kind: "compaction",
						compaction: { reason: event.reason, startedAt: Date.now() },
					},
				];
			case "compaction_end": {
				const events: UiEvent[] = [{ kind: "compaction", compaction: null }];
				if (event.errorMessage) events.push({ kind: "error", message: event.errorMessage });
				return events;
			}
			case "session_info_changed":
				return [{ kind: "session", id: this.#sessionId, ...(event.name ? { name: event.name } : {}) }];
			case "thinking_level_changed":
				return [{ kind: "thinking", level: event.level, available: [] }];
			default:
				return [];
		}
	}
}
