// The Feishu HTTP calls, behind one small interface.
//
// Everything above this file works against `FeishuSender`, so the streaming and
// approval logic can be tested without a network, and the SDK import stays in
// this one module.
import { createReadStream } from "node:fs";
import * as lark from "@larksuiteoapi/node-sdk";

export type MsgType = "text" | "interactive" | "image" | "file";

export type SentMessage = { messageId?: string };

/** The three calls the connector makes. Every failure must reject. */
export type FeishuSender = {
	create(chatId: string, msgType: MsgType, content: string): Promise<SentMessage>;
	reply(messageId: string, msgType: MsgType, content: string): Promise<SentMessage>;
	/** Rewrite a message that was created with `update_multi`. */
	patch(messageId: string, content: string): Promise<void>;
};

export type BotInfo = { name?: string; openId?: string };

/** Feishu's own answer shape for the bot endpoints. */
type BotResponse = { code?: number; msg?: string; bot?: { app_name?: string; open_id?: string } };

export class LarkApi implements FeishuSender {
	readonly #client: lark.Client;

	constructor(credentials: { appId: string; appSecret: string }) {
		this.#client = new lark.Client({
			appId: credentials.appId,
			appSecret: credentials.appSecret,
			// A chatty SDK logger would bury the connector's own log in the server output.
			loggerLevel: lark.LoggerLevel.error,
		});
	}

	async create(chatId: string, msgType: MsgType, content: string): Promise<SentMessage> {
		const response = await this.#client.im.message.create({
			params: { receive_id_type: "chat_id" },
			data: { receive_id: chatId, msg_type: msgType, content },
		});
		return { messageId: response.data?.message_id };
	}

	async reply(messageId: string, msgType: MsgType, content: string): Promise<SentMessage> {
		const response = await this.#client.im.message.reply({
			path: { message_id: messageId },
			data: { msg_type: msgType, content },
		});
		return { messageId: response.data?.message_id };
	}

	async patch(messageId: string, content: string): Promise<void> {
		await this.#client.im.message.patch({ path: { message_id: messageId }, data: { content } });
	}

	/**
	 * Upload one file and post it into a chat. Feishu keeps images and files in
	 * separate key spaces (`image_key` vs `file_key`), and picks the message type
	 * from that — so the caller says which one it is.
	 */
	async sendAttachment(chatId: string, absolutePath: string, name: string, kind: "image" | "file"): Promise<void> {
		if (kind === "image") {
			const uploaded = await this.#client.im.image.create({
				data: { image_type: "message", image: createReadStream(absolutePath) },
			});
			const key = uploaded?.image_key;
			if (!key) throw new Error("图片上传没有返回 image_key");
			await this.create(chatId, "image", JSON.stringify({ image_key: key }));
			return;
		}
		const uploaded = await this.#client.im.file.create({
			data: { file_type: "stream", file_name: name, file: createReadStream(absolutePath) },
		});
		const key = uploaded?.file_key;
		if (!key) throw new Error("文件上传没有返回 file_key");
		await this.create(chatId, "file", JSON.stringify({ file_key: key }));
	}

	/** Bytes of an image the message carried. */
	async imageBytes(messageId: string, key: string): Promise<{ bytes: Uint8Array; mimeType: string }> {
		const response = await this.#client.im.messageResource.get({
			path: { message_id: messageId, file_key: key },
			params: { type: "image" },
		});
		const bytes = await readAll(response.getReadableStream());
		const header: unknown = response.headers?.["content-type"] ?? response.headers?.["Content-Type"];
		return { bytes, mimeType: typeof header === "string" ? header : "image/png" };
	}

	/** Bytes of a file the message carried (documents, voice notes, video). */
	async fileBytes(messageId: string, key: string): Promise<Uint8Array> {
		const response = await this.#client.im.messageResource.get({
			path: { message_id: messageId, file_key: key },
			params: { type: "file" },
		});
		return readAll(response.getReadableStream());
	}

	/** A group's display name. Events do not always carry it, and the binding list reads better with it. */
	async chatName(chatId: string): Promise<string | undefined> {
		const response = await this.#client.im.chat.get({
			path: { chat_id: chatId },
			params: { user_id_type: "open_id" },
		});
		return response.data?.name;
	}

	/** The bot's own name and open id, for the status page and the self-echo check. */
	async botInfo(): Promise<BotInfo> {
		const response = await this.#client.request<BotResponse>({ method: "GET", url: "/open-apis/bot/v3/info" });
		const bot = response?.bot;
		return {
			...(bot?.app_name ? { name: bot.app_name } : {}),
			...(bot?.open_id ? { openId: bot.open_id } : {}),
		};
	}
}

export type RefreshedTokens = { accessToken: string; refreshToken?: string; expiresAt?: number; scope?: string };

/** Exchange the `code` Feishu put in the redirect for a token pair. */
export async function exchangeAuthorizationCode(
	credentials: { appId: string; appSecret: string },
	code: string,
): Promise<RefreshedTokens> {
	const client = new lark.Client({
		appId: credentials.appId,
		appSecret: credentials.appSecret,
		loggerLevel: lark.LoggerLevel.error,
	});
	const response = await client.authen.v1.oidcAccessToken.create({
		data: { grant_type: "authorization_code", code },
	});
	const data = response?.data;
	if (!data?.access_token) throw new Error(`换取用户 token 失败：${response?.msg ?? "没有返回 access_token"}`);
	return {
		accessToken: data.access_token,
		...(data.refresh_token ? { refreshToken: data.refresh_token } : {}),
		...(typeof data.expires_in === "number" ? { expiresAt: Date.now() + data.expires_in * 1000 } : {}),
		...(data.scope ? { scope: data.scope } : {}),
	};
}

/**
 * Exchange a refresh token for a new user access token. Feishu rotates the
 * refresh token on some grants, so a returned one replaces the stored one.
 */
export async function refreshUserToken(credentials: { appId: string; appSecret: string }, refreshToken: string): Promise<RefreshedTokens> {
	const client = new lark.Client({
		appId: credentials.appId,
		appSecret: credentials.appSecret,
		loggerLevel: lark.LoggerLevel.error,
	});
	const response = await client.authen.v1.oidcRefreshAccessToken.create({
		data: { grant_type: "refresh_token", refresh_token: refreshToken },
	});
	const data = response?.data;
	if (!data?.access_token) {
		throw new Error(`刷新用户 token 失败：${response?.msg ?? "没有返回 access_token"}`);
	}
	return {
		accessToken: data.access_token,
		...(data.refresh_token ? { refreshToken: data.refresh_token } : {}),
		...(typeof data.expires_in === "number" ? { expiresAt: Date.now() + data.expires_in * 1000 } : {}),
		...(data.scope ? { scope: data.scope } : {}),
	};
}

/** Drains a download stream; Feishu streams attachments rather than buffering them. */
async function readAll(stream: NodeJS.ReadableStream): Promise<Uint8Array> {
	const chunks: Buffer[] = [];
	for await (const chunk of stream) {
		chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "binary") : Buffer.from(chunk as Uint8Array));
	}
	return Buffer.concat(chunks);
}

/** The app id in a `tenant_access_token` is per app, so tokens are not cached here. */
export function isFeishuError(error: unknown): error is { code?: number; msg?: string } {
	return typeof error === "object" && error !== null && "code" in error;
}

export function feishuErrorMessage(error: unknown): string {
	if (isFeishuError(error) && typeof error.msg === "string") {
		return `飞书接口错误 ${error.code ?? ""}: ${error.msg}`.trim();
	}
	return error instanceof Error ? error.message : String(error);
}
