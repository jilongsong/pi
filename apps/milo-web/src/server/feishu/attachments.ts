// Attachments on a Feishu message, turned into something a Milo prompt can carry.
//
// Images go in as prompt images (the model sees them directly). Files cannot:
// the kernel prompt takes text and images only, so a file is written to the
// agent's inbox and its absolute path is named in the prompt — the model reads it
// with its own tools, which keeps the bytes out of the conversation.
import { mkdirSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { PromptImage } from "../../contract/api.ts";
import type { InboundMessage } from "./inbound.ts";

/** Feishu's own limits are larger; these keep one message from becoming a batch job. */
export const MAX_IMAGES = 4;
export const MAX_FILES = 3;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

/** Feishu returns the bytes and a content type; anything the prompt cannot carry is skipped. */
export type AttachmentFetcher = {
	image(messageId: string, key: string): Promise<{ bytes: Uint8Array; mimeType: string }>;
	file(messageId: string, key: string): Promise<Uint8Array>;
};

/** The four types the prompt accepts, or undefined when the bytes are something else. */
export function promptMime(mimeType: string | undefined, fileName?: string): PromptImage["mimeType"] | undefined {
	const normalized = (mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
	if (IMAGE_TYPES.has(normalized)) return normalized as PromptImage["mimeType"];
	const byExtension: Record<string, PromptImage["mimeType"]> = {
		".png": "image/png",
		".jpg": "image/jpeg",
		".jpeg": "image/jpeg",
		".webp": "image/webp",
		".gif": "image/gif",
	};
	return byExtension[extname(fileName ?? "").toLowerCase()];
}

/** A file name from Feishu, made safe for a path and short enough to read in a prompt. */
export function safeFileName(name: string, fallback = "attachment"): string {
	const base = name.split(/[\\/]/).pop() ?? fallback;
	const cleaned = base.replace(/[<>:"|?*\u0000-\u001f]/g, "_").trim();
	const trimmed = cleaned.length > 80 ? cleaned.slice(-80) : cleaned;
	return trimmed.length > 0 ? trimmed : fallback;
}

/**
 * What the model is told: the person's text, then one line per saved file. An
 * image-only message still needs a prompt, so the text may be empty.
 */
export function promptText(text: string, savedPaths: readonly string[]): string {
	if (savedPaths.length === 0) return text;
	const list = savedPaths.map((path) => `- ${path}`).join("\n");
	const header = "（飞书附件已保存在本机，需要时用工具读取）";
	return text.length > 0 ? `${text}\n\n${header}\n${list}` : `${header}\n${list}`;
}

export type CollectedAttachments = {
	images: PromptImage[];
	/** Absolute paths of the files this call saved. */
	savedPaths: string[];
	/** What could not be used, named so the chat can be told. */
	skipped: string[];
};

/**
 * Downloads what the message carries and prepares it for one prompt. A failed
 * download is reported, not thrown: losing one attachment must not drop the
 * question with it.
 */
export async function collectAttachments(
	message: InboundMessage,
	fetcher: AttachmentFetcher,
	options: { sessionId: string; agentDir?: string } = { sessionId: "session" },
): Promise<CollectedAttachments> {
	const result: CollectedAttachments = { images: [], savedPaths: [], skipped: [] };
	for (const key of message.imageKeys.slice(0, MAX_IMAGES)) {
		try {
			const image = await fetcher.image(message.messageId, key);
			const mimeType = promptMime(image.mimeType);
			if (!mimeType) {
				result.skipped.push(`图片 ${key}`);
				continue;
			}
			result.images.push({ data: Buffer.from(image.bytes).toString("base64"), mimeType });
		} catch {
			result.skipped.push(`图片 ${key}`);
		}
	}
	const inbox = join(options.agentDir ?? getAgentDir(), "feishu", "inbox", options.sessionId);
	for (const file of message.files.slice(0, MAX_FILES)) {
		try {
			const bytes = await fetcher.file(message.messageId, file.key);
			if (bytes.byteLength > MAX_FILE_BYTES) {
				result.skipped.push(`${file.name}（超过 20MB）`);
				continue;
			}
			mkdirSync(inbox, { recursive: true });
			const path = join(inbox, `${message.messageId.slice(-8)}-${safeFileName(file.name)}`);
			writeFileSync(path, bytes);
			result.savedPaths.push(path);
		} catch {
			result.skipped.push(file.name);
		}
	}
	return result;
}
