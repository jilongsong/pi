// Image attachments for the composer and the message editor: reading picked,
// pasted, or dropped files into what the prompt request carries, and reading
// the bytes of an image that is already part of a message back out again.
import { MAX_PROMPT_IMAGE_CHARS, type PromptImage } from "../../contract/api.ts";
import type { UiBlock, UiImage } from "../../contract/events.ts";
import { attachmentUrl } from "../api.ts";

/** The only image types the kernel hands to a provider without converting them. */
export const SUPPORTED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type ImageMime = (typeof SUPPORTED_IMAGE_TYPES)[number];

/** One image waiting to be sent, previewed from the same data URL the server gets. */
export type Attachment = { key: number; name: string; mimeType: ImageMime; data: string; preview: string };

/** A message's attachments as the page got them, plus the files it could not use. */
export type LoadedAttachments = { attachments: Attachment[]; problems: string[] };

/** What an <img> points at: inline bytes for a live turn, the route for a transcript. */
export function imageSource(sessionId: string, image: UiImage): string {
	return image.source === "inline"
		? `data:${image.mimeType};base64,${image.data}`
		: attachmentUrl(sessionId, image);
}

/** The payload the prompt and edit requests carry. */
export function promptImagesOf(attachments: readonly Attachment[]): PromptImage[] {
	return attachments.map(({ data, mimeType }) => ({ data, mimeType }));
}

/** False for anything the kernel would have to convert, which the page rejects up front. */
export function isSupportedImageType(value: string): value is ImageMime {
	return (SUPPORTED_IMAGE_TYPES as readonly string[]).includes(value);
}

let nextKey = 0;

function toDataUrl(mimeType: string, data: string): string {
	return `data:${mimeType};base64,${data}`;
}

/** Reads any blob as a data URL; the preview and the payload both come from it. */
function readAsDataUrl(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
		reader.onerror = () => reject(reader.error ?? new Error("无法读取文件"));
		reader.readAsDataURL(blob);
	});
}

/** The base64 half of a data URL, which is what a prompt request carries. */
function base64Of(dataUrl: string): string {
	const separator = dataUrl.indexOf(",");
	return separator < 0 ? "" : dataUrl.slice(separator + 1);
}

/**
 * Read picked, pasted, or dropped files into attachments.
 *
 * `room` is how many more images the message may carry; files over the limit,
 * in an unsupported format, or too large are reported as problems instead of
 * being silently dropped.
 */
export async function readImageFiles(files: readonly File[], room: number): Promise<LoadedAttachments> {
	const attachments: Attachment[] = [];
	const problems: string[] = [];
	const images = files.filter((file) => file.type.startsWith("image/"));
	if (images.length === 0) return { attachments, problems };
	if (room <= 0) return { attachments, problems: ["这条消息的图片数量已到上限。"] };
	if (images.length > room) problems.push(`最多还能再加 ${room} 张图片，多余的没有加入。`);
	for (const file of images.slice(0, room)) {
		let dataUrl: string;
		try {
			dataUrl = await readAsDataUrl(file);
		} catch {
			problems.push(`读取 ${file.name || "图片"} 失败。`);
			continue;
		}
		const separator = dataUrl.indexOf(",");
		const mimeType = dataUrl.slice("data:".length, dataUrl.indexOf(";"));
		if (separator < 0 || !isSupportedImageType(mimeType)) {
			problems.push("只支持 PNG、JPEG、WebP、GIF 图片。");
			continue;
		}
		const data = dataUrl.slice(separator + 1);
		if (data.length > MAX_PROMPT_IMAGE_CHARS) {
			problems.push(`${file.name || "图片"} 太大，单张上限约 9 MB。`);
			continue;
		}
		attachments.push({ key: nextKey++, name: file.name || "图片", mimeType, data, preview: dataUrl });
	}
	return { attachments, problems };
}

/**
 * Attachments of a message that is already in the thread, so the editor can
 * remove or add to them. A reloaded message only carries transcript
 * references, and those bytes are fetched once here.
 */
export async function messageAttachments(
	sessionId: string,
	blocks: readonly UiBlock[],
): Promise<LoadedAttachments> {
	const attachments: Attachment[] = [];
	const problems: string[] = [];
	for (const block of blocks) {
		if (block.type !== "image") continue;
		const { image } = block;
		if (!isSupportedImageType(image.mimeType)) {
			problems.push("这张图片的格式不能重新发送。");
			continue;
		}
		if (image.source === "inline") {
			attachments.push({
				key: nextKey++,
				name: "图片",
				mimeType: image.mimeType,
				data: image.data,
				preview: toDataUrl(image.mimeType, image.data),
			});
			continue;
		}
		try {
			const response = await fetch(imageSource(sessionId, image));
			if (!response.ok) throw new Error(String(response.status));
			const data = base64Of(await readAsDataUrl(await response.blob()));
			if (data.length === 0) throw new Error("empty");
			attachments.push({
				key: nextKey++,
				name: "图片",
				mimeType: image.mimeType,
				data,
				preview: toDataUrl(image.mimeType, data),
			});
		} catch {
			problems.push("有一张图片读不回来了，重新发送时不会带上它。");
		}
	}
	return { attachments, problems };
}
