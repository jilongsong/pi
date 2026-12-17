// The Feishu connector: one long connection, one session per chat, one card per answer.
//
// Inbound: `im.message.receive_v1` → dedupe → rules (`inbound.ts`) → the binding's
// Milo session. Outbound: the session's `UiEvent` stream → a card that is patched
// while the answer grows. Approvals go both ways: the broker broadcasts to the
// page and to this connector, and the connector posts a card whose buttons answer
// the same request (`approval-cards.ts`).
//
// Nothing here starts on its own: `start()` refuses without credentials,
// `main.ts` only calls it when the stored config says enabled.
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { UiBlock, UiEvent, UiMessage } from "../../contract/events.ts";
import type {
	FeishuBinding,
	FeishuConfig,
	FeishuConfigPatch,
	FeishuLogEntry,
	FeishuResponse,
	FeishuState,
	FeishuStatus,
} from "../../contract/feishu.ts";
import type { HostedSession, SessionHost } from "../session-host.ts";
import {
	LarkApi,
	type BotInfo,
	exchangeAuthorizationCode,
	type FeishuSender,
	feishuErrorMessage,
	refreshUserToken,
} from "./api.ts";
import { resolveWorkspaceFile } from "../artifacts.ts";
import { ApprovalCards, DECISION_LABELS } from "./approval-cards.ts";
import { collectAttachments, promptText } from "./attachments.ts";
import { HELP_TEXT, noticeCard } from "./card.ts";
import { FeishuConnection } from "./connection.ts";
import { FeishuStore } from "./config.ts";
import { LarkUserStore, needsRefresh } from "./lark-user.ts";
import { authorizeUrl, OauthStates } from "./oauth.ts";
import {
	bindingKey,
	type Command,
	decideInbound,
	Dedupe,
	type InboundMessage,
	readCardAction,
	readMessageEvent,
} from "./inbound.ts";
import { sendText, StreamCard, targetFor, textContent } from "./outbound.ts";

/** The log the page shows: enough to see a broken app, not a transcript. */
const MAX_LOG = 120;

type Run = {
	card?: StreamCard;
	/** Text of the answer being streamed, so a broken card can still be delivered. */
	text: string;
	startedAt: number;
	/** Feishu message that asked; the answer replies to it. */
	replyTo?: string;
	/** Files the run registered for the page, re-sent to the chat at the end. */
	artifacts: { path: string; name: string; kind: "image" | "file" }[];
};

type Binding = FeishuBinding & { sessionId: string };

export type FeishuConnectorDeps = {
	host: SessionHost;
};

export class FeishuConnector {
	readonly #host: SessionHost;
	readonly #store: FeishuStore;
	readonly #userTokens = new LarkUserStore();
	readonly #states = new OauthStates();

	#state: FeishuState = "off";
	#message: string | undefined;
	#startedAt: number | undefined;
	#bot: BotInfo = {};
	#log: FeishuLogEntry[] = [];
	#api: LarkApi | null = null;
	#approvalCards: ApprovalCards | null = null;
	#connection: FeishuConnection | null = null;
	readonly #dedupe = new Dedupe();
	readonly #bindings = new Map<string, Binding>();
	readonly #sessions = new Map<string, { hosted: HostedSession; unsubscribe: () => void }>();
	readonly #runs = new Map<string, Run>();
	readonly #queues = new Map<string, Promise<void>>();

	constructor(deps: FeishuConnectorDeps) {
		this.#host = deps.host;
		this.#store = new FeishuStore(getAgentDir());
		for (const binding of this.#store.bindings()) this.#bindings.set(binding.bindingKey, binding);
	}

	// --- surface the page and the routes use ---------------------------------

	config(): FeishuConfig {
		return this.#store.config();
	}

	/** The stored config, with the secret replaced by nothing: it never leaves the server. */
	privateView(): FeishuConfig {
		const config = this.#store.config();
		return { ...config, appSecret: "" };
	}

	status(): FeishuStatus {
		const config = this.#store.config();
		return {
			state: this.#state,
			...(this.#message ? { message: this.#message } : {}),
			...(this.#startedAt ? { startedAt: this.#startedAt } : {}),
			...(this.#bot.name ? { botName: this.#bot.name } : {}),
			configured: config.appId.length > 0 && config.appSecret.length > 0,
			config: this.privateView(),
		};
	}

	bindings(): FeishuBinding[] {
		return [...this.#bindings.values()]
			.map((binding) => {
				const hosted = this.#sessions.get(binding.bindingKey)?.hosted;
				return {
					...binding,
					...(hosted ? { sessionTitle: hosted.title(), running: hosted.isStreaming } : {}),
				};
			})
			.sort((left, right) => right.updatedAt - left.updatedAt);
	}

	log(): FeishuLogEntry[] {
		return [...this.#log];
	}

	response(): FeishuResponse {
		return {
			status: this.status(),
			bindings: this.bindings(),
			log: this.log(),
			userToken: this.#userTokens.describe(),
		};
	}

	/** Merge a patch, then apply it: the connection is rebuilt when credentials changed. */
	async saveConfig(patch: FeishuConfigPatch): Promise<FeishuResponse> {
		const before = this.#store.config();
		const next = this.#store.save(patch);
		if (patch.larkUserToken || patch.larkRefreshToken) {
			await this.#saveUserToken(patch.larkUserToken ?? "", patch.larkRefreshToken ?? "");
		}
		const credentialsChanged =
			before.appId !== next.appId || before.appSecret !== next.appSecret || before.enabled !== next.enabled;
		if (credentialsChanged) {
			this.stop();
			if (next.enabled) await this.start();
		} else {
			this.#note("info", "配置已保存，长连接不需要重启");
		}
		return this.response();
	}

	async setEnabled(enabled: boolean): Promise<FeishuResponse> {
		return this.saveConfig({ enabled });
	}

	/**
	 * The URL that starts the user-identity flow. Opening it in a browser is what
	 * shows Feishu's QR code; the browser, not the phone, has to be the one that
	 * follows the redirect back to this server.
	 */
	authorizationUrl(): string {
		const config = this.#store.config();
		if (!config.appId) throw new Error("先保存 App ID");
		if (!config.redirectUri) throw new Error("先填重定向地址（要和开放平台里登记的完全一致）");
		return authorizeUrl({ appId: config.appId, redirectUri: config.redirectUri, state: this.#states.start() });
	}

	/** Redeem the redirect's code. Returns the message the browser's page shows. */
	async completeAuthorization(code: string, state: string): Promise<{ ok: boolean; message: string }> {
		if (!this.#states.consume(state)) return { ok: false, message: "授权链接已过期，请重新发起。" };
		const config = this.#store.config();
		if (!config.appId || !config.appSecret) return { ok: false, message: "应用凭证不完整。" };
		try {
			const tokens = await exchangeAuthorizationCode({ appId: config.appId, appSecret: config.appSecret }, code);
			this.#userTokens.write(tokens);
			this.#note("info", "lark 用户身份已授权，新会话的 lark MCP 会带上它");
			return { ok: true, message: "用户身份已保存，文档搜索可用了。" };
		} catch (error) {
			const message = feishuErrorMessage(error);
			this.#note("error", `授权失败：${message}`);
			return { ok: false, message };
		}
	}

	/** Send a card to a chat so the operator can see the whole path work. */
	async sendTest(chatId: string): Promise<FeishuResponse> {
		const api = this.#sender();
		if (!api) return this.response();
		try {
			await api.create(
				chatId,
				"interactive",
				JSON.stringify(noticeCard("Milo 连接器", "这张卡片说明凭证、发消息与卡片格式都通了。")),
			);
			this.#note("info", `测试卡片已发送到 ${chatId}`);
		} catch (error) {
			this.#note("error", `测试卡片发送失败：${feishuErrorMessage(error)}`);
		}
		return this.response();
	}

	// --- lifecycle ----------------------------------------------------------

	async start(): Promise<void> {
		if (this.#connection) return;
		const config = this.#store.config();
		if (!config.enabled) {
			this.#state = "off";
			this.#message = "连接器未启用";
			return;
		}
		if (!config.appId || !config.appSecret) {
			this.#state = "error";
			this.#message = "缺少 app_id 或 app_secret";
			this.#note("error", this.#message);
			return;
		}
		const api = new LarkApi({ appId: config.appId, appSecret: config.appSecret });
		this.#api = api;
		this.#approvalCards = new ApprovalCards(api);
		this.#startedAt = Date.now();
		try {
			this.#bot = await api.botInfo();
		} catch (error) {
			// A missing bot/v3/info scope is not fatal: everything else still works.
			this.#note("warn", `读机器人信息失败，不影响收发：${feishuErrorMessage(error)}`);
		}
		await this.#ensureUserToken(config);
		const connection = new FeishuConnection(
			{ appId: config.appId, appSecret: config.appSecret },
			{
				onMessage: (payload) => this.handleMessage(payload),
				onAction: (payload) => this.handleAction(payload),
				onState: (state, message) => {
					this.#state = state === "reconnecting" ? "connecting" : state;
					this.#message = message;
					if (state === "online") this.#note("info", `长连接就绪${this.#bot.name ? `：${this.#bot.name}` : ""}`);
					if (state === "error") this.#note("error", `长连接错误：${message ?? "未知"}`);
				},
			},
		);
		this.#connection = connection;
		try {
			await connection.start();
		} catch (error) {
			this.#connection = null;
			this.#state = "error";
			this.#message = feishuErrorMessage(error);
			this.#note("error", `连接飞书失败：${this.#message}`);
		}
	}

	stop(): void {
		this.#connection?.stop();
		this.#connection = null;
		for (const { unsubscribe } of this.#sessions.values()) unsubscribe();
		this.#sessions.clear();
		for (const run of this.#runs.values()) run.card?.dispose();
		this.#runs.clear();
		this.#api = null;
		this.#approvalCards = null;
		this.#state = "off";
		this.#message = undefined;
	}

	// --- inbound ------------------------------------------------------------

	async handleMessage(payload: unknown): Promise<void> {
		const message = readMessageEvent(payload);
		if (!message) return;
		if (!this.#dedupe.first(message.eventId)) return;
		const decision = decideInbound(message, {
			...(this.#bot.openId ? { botOpenId: this.#bot.openId } : {}),
			groupPolicy: this.#store.config().groupPolicy,
		});
		if (decision.kind === "ignore") {
			this.#note("info", `忽略一条消息：${decision.reason}`);
			return;
		}
		const key = bindingKey(message.chatId, message.threadId);
		await this.#enqueue(key, async () => {
			try {
				if (decision.kind === "command") await this.#command(key, decision.command, message);
				else await this.#prompt(key, decision.text, message);
			} catch (error) {
				this.#note("error", `处理消息失败：${feishuErrorMessage(error)}`);
				await this.#reply(message, `处理失败：${feishuErrorMessage(error)}`);
			}
		});
	}

	async handleAction(payload: unknown): Promise<unknown> {
		const action = readCardAction(payload);
		if (!action) return { toast: { type: "info", content: "这张卡片已经处理过了" } };
		if (action.eventId && !this.#dedupe.first(action.eventId)) {
			return { toast: { type: "info", content: "正在处理这个点击" } };
		}
		const hosted = await this.#hostedFor(action.sessionId);
		if (!hosted) return { toast: { type: "error", content: "会话已经不在了" } };
		const applied = hosted.decideApproval(action.approvalId, action.decision);
		const label = DECISION_LABELS[action.decision];
		if (!applied) return { toast: { type: "warning", content: `这条审批已经在别处处理（${label}未生效）` } };
		await this.#approvalCards?.resolve(action.approvalId, "工具调用", label, "飞书");
		this.#note("info", `审批已从飞书处理：${label}`);
		return { toast: { type: "success", content: label } };
	}

	async #command(key: string, command: Command, message: InboundMessage): Promise<void> {
		switch (command.name) {
			case "help":
				await this.#reply(message, HELP_TEXT, true);
				return;
			case "new": {
				await this.#reset(key, message.chatId, message.chatName);
				await this.#reply(message, "新会话已就绪，直接发消息即可。");
				return;
			}
			case "stop": {
				const hosted = await this.#hostedForBinding(key);
				if (!hosted) {
					await this.#reply(message, "这个会话还没有开始。");
					return;
				}
				await hosted.abort();
				const run = this.#runs.get(key);
				await run?.card?.finish("stopped", "已按你的要求停止");
				if (run?.card?.broken) await this.#reply(message, "已停止。");
				return;
			}
			case "status": {
				const binding = this.#bindings.get(key);
				const hosted = binding ? await this.#hostedFor(binding.sessionId) : null;
				if (!binding || !hosted) {
					await this.#reply(message, "这个群还没有绑定会话，发一条消息就会创建。");
					return;
				}
				const snapshot = hosted.snapshot();
				const lines = [
					`状态：${snapshot.isStreaming ? "运行中" : "空闲"}`,
					`会话：${snapshot.id.slice(0, 8)} · ${snapshot.model}`,
					`目录：${snapshot.cwd}`,
					`已收消息：${binding.messages}`,
					`待审批：${snapshot.approvals.length}`,
				];
				await this.#reply(message, lines.join("\n"));
				return;
			}
			case "unknown":
				await this.#reply(message, `不认识 ${command.token}，用 /help 看可用命令。`);
				return;
		}
	}

	async #prompt(key: string, text: string, message: InboundMessage): Promise<void> {
		const hosted = await this.#ensureSession(key, message.chatId, message.chatName);
		const binding = this.#bindings.get(key);
		if (binding) {
			binding.messages += 1;
			binding.updatedAt = Date.now();
			binding.lastText = text.slice(0, 120);
			this.#store.saveBindings([...this.#bindings.values()]);
		}
		const config = this.#store.config();
		const run: Run = { text: "", startedAt: Date.now(), replyTo: message.messageId, artifacts: [] };
		this.#runs.set(key, run);
		if (config.streamingCard && this.#sender()) {
			const card = new StreamCard(this.#sender() as FeishuSender, targetFor(message.chatId, message.messageId));
			await card.start();
			if (!card.broken) run.card = card;
			else run.card = undefined;
		}
		const attachments = await this.#collect(message, hosted);
		await hosted.prompt(promptText(text, attachments.savedPaths), attachments.images);
	}

	// --- sessions -----------------------------------------------------------

	async #ensureSession(key: string, chatId: string, chatName?: string): Promise<HostedSession> {
		const existing = this.#bindings.get(key);
		if (existing) {
			const hosted = await this.#hostedFor(existing.sessionId);
			// A restart keeps the binding on disk but drops the subscription, so a
			// recovered session has to be re-attached before it can stream anything.
			if (hosted) {
				this.#bind(key, hosted);
				return hosted;
			}
		}
		await this.#reset(key, chatId, chatName);
		const binding = this.#bindings.get(key);
		if (!binding) throw new Error("绑定没有建立");
		const hosted = await this.#hostedFor(binding.sessionId);
		if (!hosted) throw new Error("会话没有建立");
		return hosted;
	}

	/** Attach the session's event stream to a chat, once. */
	#bind(key: string, hosted: HostedSession): void {
		const attached = this.#sessions.get(key);
		if (attached?.hosted.id === hosted.id) return;
		attached?.unsubscribe();
		const unsubscribe = hosted.subscribe((event) => this.#onEvent(key, hosted, event));
		this.#sessions.set(key, { hosted, unsubscribe });
	}

	/** Point a chat at a fresh session; the old one keeps its transcript in Milo. */
	async #reset(key: string, chatId: string, chatName?: string): Promise<void> {
		const previous = this.#sessions.get(key);
		if (previous) {
			previous.unsubscribe();
			this.#sessions.delete(key);
		}
		const config = this.#store.config();
		const cwd = config.projectPath.length > 0 ? config.projectPath : this.#host.activeCwd;
		const hosted = await this.#host.createRemote(cwd);
		this.#sessions.delete(key);
		this.#bind(key, hosted);
		// The event carries no chat name, so ask once and keep it: the binding list is
		// unreadable when every row is an `oc_…` id.
		const name = chatName ?? (await this.#chatName(chatId));
		const binding: Binding = {
			bindingKey: key,
			chatId,
			...(name ? { chatName: name } : {}),
			...(key.includes(":thread:") ? { threadId: key.split(":thread:")[1] ?? "" } : {}),
			sessionId: hosted.id,
			sessionTitle: hosted.title(),
			running: false,
			messages: 0,
			updatedAt: Date.now(),
		};
		this.#bindings.set(key, binding);
		this.#store.saveBindings([...this.#bindings.values()]);
		this.#note("info", `已为 ${name ?? chatId} 新建会话 ${hosted.id.slice(0, 8)}`);
	}

	async #hostedFor(sessionId: string): Promise<HostedSession | null> {
		try {
			return await this.#host.ensure(sessionId);
		} catch {
			return null;
		}
	}

	async #hostedForBinding(key: string): Promise<HostedSession | null> {
		const binding = this.#bindings.get(key);
		return binding ? this.#hostedFor(binding.sessionId) : null;
	}

	// --- session events → the chat ------------------------------------------

	#onEvent(key: string, hosted: HostedSession, event: UiEvent): void {
		const run = this.#runs.get(key);
		const config = this.#store.config();
		switch (event.kind) {
			case "delta":
				if (event.channel !== "text" || !run) return;
				run.text += event.delta;
				run.card?.append(event.delta);
				return;
			case "message_end":
				if (!run) return;
				if (event.message.role === "assistant") {
					const text = textOfMessage(event.message);
					if (text.length > 0) run.text = text;
					run.card?.setText(run.text);
				}
				return;
			case "artifact": {
				if (!run || run.artifacts.length >= 3) return;
				const file = event.artifact.file;
				if (file.scope !== "workspace") return;
				const resolved = resolveWorkspaceFile(hosted.cwd, file.path);
				if (!resolved.ok) return;
				run.artifacts.push({
					path: resolved.absolutePath,
					name: event.artifact.title,
					kind: event.artifact.kind === "image" ? "image" : "file",
				});
				return;
			}
			case "tool_start":
				run?.card?.setFooter(`正在运行 ${event.toolName}`);
				return;
			case "tool_end":
				return;
			case "status":
				if (event.isStreaming || !run) return;
				void this.#finishRun(key, "done", `耗时 ${Math.round((Date.now() - run.startedAt) / 1000)} 秒`, `${hosted.snapshot().model}`);
				return;
			case "error":
				if (run) void this.#finishRun(key, "error", event.message);
				return;
			case "approval": {
				if (!config.approvalCards) return;
				const chatId = this.#chatIdFor(key);
				const cards = this.#approvalCards;
				if (!chatId || !cards) return;
				void cards.ask(event.approval, chatId, hosted.id).catch((error: unknown) => {
					this.#note("warn", `审批卡片发送失败：${feishuErrorMessage(error)}`);
				});
				return;
			}
			case "approval_resolved": {
				const cards = this.#approvalCards;
				if (!cards?.has(event.id)) return;
				void cards.resolve(event.id, "工具调用", "已在 Milo 页面处理", "页面");
				return;
			}
			default:
				return;
		}
	}

	async #finishRun(key: string, phase: "done" | "error" | "stopped", footer: string, extra?: string): Promise<void> {
		const run = this.#runs.get(key);
		if (!run) return;
		this.#runs.delete(key);
		const note = extra ? `${footer} · ${extra}` : footer;
		if (run.card) {
			await run.card.finish(phase, note);
			if (run.card.broken) await this.#replyTo(key, run.replyTo, run.text || note);
		} else {
			await this.#replyTo(key, run.replyTo, run.text || note);
		}
		await this.#sendArtifacts(key, run);
	}

	/** Send the files the run produced. A failure is logged; the answer already landed. */
	async #sendArtifacts(key: string, run: Run): Promise<void> {
		if (run.artifacts.length === 0) return;
		const chatId = this.#chatIdFor(key);
		const api = this.#sender();
		if (!chatId || !api) return;
		for (const artifact of run.artifacts) {
			try {
				await api.sendAttachment(chatId, artifact.path, artifact.name, artifact.kind);
			} catch (error) {
				this.#note("warn", `产物发送失败（${artifact.name}）：${feishuErrorMessage(error)}`);
			}
		}
	}

	// --- sending ------------------------------------------------------------

	#sender(): LarkApi | null {
		if (this.#api) return this.#api;
		const config = this.#store.config();
		if (!config.appId || !config.appSecret) return null;
		// The test button works before the connector is switched on.
		this.#api = new LarkApi({ appId: config.appId, appSecret: config.appSecret });
		return this.#api;
	}

	/**
	 * Store a user identity pasted into the page. Tokens live outside the config
	 * file because the lark MCP server reads them directly at process start.
	 */
	async #saveUserToken(accessToken: string, refreshToken: string): Promise<void> {
		const current = this.#userTokens.read();
		const next = {
			accessToken: accessToken.length > 0 ? accessToken : (current?.accessToken ?? ""),
			refreshToken: refreshToken.length > 0 ? refreshToken : current?.refreshToken,
		};
		// A pasted access token has no stated expiry; Feishu's own is two hours, so
		// assume the shorter end and let the refresh token take over.
		const tokens = next.accessToken.length > 0 ? { ...next, expiresAt: Date.now() + 110 * 60_000 } : null;
		if (!tokens || tokens.accessToken.length === 0) {
			this.#userTokens.clear();
			this.#note("info", "已清除 lark 用户身份");
			return;
		}
		this.#userTokens.write(tokens);
		this.#note("info", "已保存 lark 用户身份，新会话的 lark MCP 会带上它");
		if (tokens.refreshToken) await this.#refreshUserToken(this.#store.config());
	}

	/** Renew the user token when it is near expiry; a failure only logs. */
	async #ensureUserToken(config: FeishuConfig): Promise<void> {
		const tokens = this.#userTokens.read();
		if (!tokens || !needsRefresh(tokens)) return;
		if (!tokens.refreshToken || !config.appId || !config.appSecret) {
			this.#note("warn", "lark 用户 token 即将失效且没有 refresh token，文档搜索会再次要求授权");
			return;
		}
		await this.#refreshUserToken(config);
	}

	async #refreshUserToken(config: FeishuConfig): Promise<void> {
		const tokens = this.#userTokens.read();
		if (!tokens?.refreshToken) return;
		try {
			const refreshed = await refreshUserToken({ appId: config.appId, appSecret: config.appSecret }, tokens.refreshToken);
			this.#userTokens.write(refreshed);
			this.#note("info", "lark 用户 token 已自动续期");
		} catch (error) {
			this.#note("warn", `lark 用户 token 续期失败：${feishuErrorMessage(error)}`);
		}
	}

	/** Download what the message carried; a failure is a warning, not a lost question. */
	async #collect(
		message: InboundMessage,
		hosted: HostedSession,
	): Promise<{ images: { data: string; mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif" }[]; savedPaths: string[] }> {
		const empty = { images: [], savedPaths: [] };
		if (message.imageKeys.length === 0 && message.files.length === 0) return empty;
		const api = this.#sender();
		if (!api) {
			this.#note("warn", "收到附件，但凭证不可用，附件被忽略");
			return empty;
		}
		const collected = await collectAttachments(
			message,
			{
				image: (messageId, key) => api.imageBytes(messageId, key),
				file: (messageId, key) => api.fileBytes(messageId, key),
			},
			{ sessionId: hosted.id },
		);
		if (collected.skipped.length > 0) this.#note("warn", `附件跳过：${collected.skipped.join("、")}`);
		if (collected.images.length > 0 || collected.savedPaths.length > 0) {
			this.#note("info", `附件：${collected.images.length} 张图片，${collected.savedPaths.length} 个文件`);
		}
		return { images: collected.images, savedPaths: collected.savedPaths };
	}

	async #chatName(chatId: string): Promise<string | undefined> {
		const api = this.#sender();
		if (!api) return undefined;
		try {
			return await api.chatName(chatId);
		} catch {
			// `im:chat:readonly` may be missing; the id is a usable fallback.
			return undefined;
		}
	}

	#chatIdFor(key: string): string | undefined {
		return this.#bindings.get(key)?.chatId;
	}

	async #reply(message: InboundMessage, text: string, card = false): Promise<void> {
		const sender = this.#sender();
		if (!sender) return;
		try {
			if (card) {
				await sender.reply(message.messageId, "interactive", JSON.stringify(noticeCard("Milo", text)));
				return;
			}
			await sender.reply(message.messageId, "text", textContent(text));
		} catch (error) {
			this.#note("error", `回复失败：${feishuErrorMessage(error)}`);
		}
	}

	async #replyTo(key: string, replyTo: string | undefined, text: string): Promise<void> {
		const chatId = this.#chatIdFor(key);
		const sender = this.#sender();
		if (!chatId || !sender || text.length === 0) return;
		try {
			await sendText(sender, targetFor(chatId, replyTo), text);
		} catch (error) {
			this.#note("error", `回复失败：${feishuErrorMessage(error)}`);
		}
	}

	#enqueue(key: string, work: () => Promise<void>): Promise<void> {
		const previous = this.#queues.get(key) ?? Promise.resolve();
		const next = previous.then(work).catch((error: unknown) => {
			this.#note("error", feishuErrorMessage(error));
		});
		this.#queues.set(key, next);
		void next.finally(() => {
			if (this.#queues.get(key) === next) this.#queues.delete(key);
		});
		return next;
	}

	#note(level: FeishuLogEntry["level"], text: string): void {
		this.#log.push({ at: Date.now(), level, text });
		if (this.#log.length > MAX_LOG) this.#log.splice(0, this.#log.length - MAX_LOG);
	}
}

/** The assistant's text blocks, joined; thinking and tool blocks are not the answer. */
function textOfMessage(message: UiMessage): string {
	return message.blocks
		.filter((block): block is Extract<UiBlock, { type: "text" }> => block.type === "text")
		.map((block) => block.text)
		.join("");
}
