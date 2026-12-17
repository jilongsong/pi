// The long connection to Feishu.
//
// A WebSocket the process opens outward, so nothing has to be reachable from the
// internet: no domain, no certificate, no signature verification. The SDK owns
// reconnect and heartbeat; this file only reports the state changes and passes
// raw payloads on, leaving interpretation to `inbound.ts`.
import * as lark from "@larksuiteoapi/node-sdk";

export type ConnectionState = "connecting" | "online" | "reconnecting" | "error";

export type ConnectionHandlers = {
	/** One `im.message.receive_v1`, raw. */
	onMessage(payload: unknown): Promise<void>;
	/** One card button press; the return value goes back to Feishu as the callback body. */
	onAction(payload: unknown): Promise<unknown>;
	onState(state: ConnectionState, message?: string): void;
};

export class FeishuConnection {
	readonly #appId: string;
	readonly #appSecret: string;
	readonly #handlers: ConnectionHandlers;
	#client: lark.WSClient | null = null;

	constructor(credentials: { appId: string; appSecret: string }, handlers: ConnectionHandlers) {
		this.#appId = credentials.appId;
		this.#appSecret = credentials.appSecret;
		this.#handlers = handlers;
	}

	/** Opens the connection. Resolves once the SDK accepted the start call, not once online. */
	async start(): Promise<void> {
		this.#handlers.onState("connecting");
		const dispatcher = new lark.EventDispatcher({ loggerLevel: lark.LoggerLevel.error }).register({
			"im.message.receive_v1": async (payload: unknown) => {
				await this.#handlers.onMessage(payload);
			},
			"card.action.trigger": async (payload: unknown) => this.#handlers.onAction(payload),
		});
		const client = new lark.WSClient({
			appId: this.#appId,
			appSecret: this.#appSecret,
			loggerLevel: lark.LoggerLevel.error,
			autoReconnect: true,
			onReady: () => this.#handlers.onState("online"),
			onReconnecting: () => this.#handlers.onState("reconnecting", "长连接断开，正在重连"),
			onReconnected: () => this.#handlers.onState("online"),
			onError: (error: Error) => this.#handlers.onState("error", error.message),
		});
		this.#client = client;
		try {
			await client.start({ eventDispatcher: dispatcher });
		} catch (error) {
			this.#client = null;
			this.#handlers.onState("error", error instanceof Error ? error.message : String(error));
			throw error;
		}
	}

	stop(): void {
		const client = this.#client;
		this.#client = null;
		if (!client) return;
		try {
			client.close({ force: true });
		} catch {
			// Already closed, or the socket died on its own; nothing left to release.
		}
	}

	/** The SDK's own view, for the status page. */
	status(): { state: string; reconnectAttempts?: number } {
		const client = this.#client;
		if (!client) return { state: "off" };
		try {
			const status = client.getConnectionStatus();
			return {
				state: String(status.state ?? "unknown"),
				...(typeof status.reconnectAttempts === "number" ? { reconnectAttempts: status.reconnectAttempts } : {}),
			};
		} catch {
			return { state: "unknown" };
		}
	}
}
