// The connector registry.
//
// Every connector knows how to describe itself, take a patch, flip its switch and
// send a test message. The registry is the only place that knows which ones
// exist, so a new chat system (企业微信, 钉钉, …) is one entry here plus its own
// driver — the routes and the library page do not change.
import {
	CONNECTOR_PATCH_SCHEMAS,
	type ConnectorDetail,
	type ConnectorId,
	type ConnectorSummary,
	type FeishuConnectorDetail,
	connectorTestRequestSchema,
} from "../contract/connectors.ts";
import type { FeishuConnector } from "./feishu/connector.ts";

/** What a driver must provide; no driver knows about HTTP. */
export type ConnectorDriver = {
	readonly id: ConnectorId;
	summary(): ConnectorSummary;
	/** The connector's own settings, tagged with its id. */
	detail(): ConnectorDetail;
	/** `input` is the raw request body: the driver validates it against its own schema. */
	patch(input: unknown): Promise<ConnectorDetail>;
	setEnabled(enabled: boolean): Promise<ConnectorDetail>;
	/** `input` is the raw test request, validated here. */
	test(input: unknown): Promise<ConnectorDetail>;
	/** Connectors that sign a user in through a browser expose this URL. */
	authorizationUrl?(): string;
	/** The browser's landing page after the provider redirects back. */
	completeAuthorization?(code: string, state: string): Promise<{ ok: boolean; message: string }>;
};

export type ConnectorDeps = {
	feishu: FeishuConnector;
};

/** The Feishu connector wrapped so the routes can treat every connector alike. */
function feishuDriver(feishu: FeishuConnector): ConnectorDriver {
	const summary = (): ConnectorSummary => {
		const status = feishu.status();
		const bindings = feishu.bindings().length;
		const detail = [status.botName, bindings > 0 ? `${bindings} 个群已绑定` : undefined].filter(Boolean).join(" · ");
		return {
			id: "feishu",
			name: "飞书",
			description: "群与私聊接入 Milo；回答以流式卡片回帖，工具审批可在飞书里点。",
			state: status.state,
			...(status.message ? { message: status.message } : {}),
			configured: status.configured,
			enabled: status.config.enabled,
			...(detail.length > 0 ? { detail } : {}),
		};
	};
	const detail = (): FeishuConnectorDetail => {
		const response = feishu.response();
		return {
			id: "feishu",
			summary: summary(),
			config: response.status.config,
			bindings: response.bindings,
			log: response.log,
			userToken: response.userToken,
		};
	};
	return {
		id: "feishu",
		summary,
		detail,
		async patch(input) {
			const parsed = CONNECTOR_PATCH_SCHEMAS.feishu.safeParse(input);
			if (!parsed.success) throw new Error("请求格式不对");
			await feishu.saveConfig(parsed.data);
			return detail();
		},
		async setEnabled(enabled) {
			await feishu.setEnabled(enabled);
			return detail();
		},
		async test(input) {
			const parsed = connectorTestRequestSchema.safeParse(input);
			if (!parsed.success) throw new Error("请求格式不对");
			await feishu.sendTest(parsed.data.target);
			return detail();
		},
		authorizationUrl: () => feishu.authorizationUrl(),
		completeAuthorization: (code, state) => feishu.completeAuthorization(code, state),
	};
}

/** Every connector, in the order the library lists them. */
export class Connectors {
	readonly #drivers: ConnectorDriver[];

	constructor(deps: ConnectorDeps) {
		this.#drivers = [feishuDriver(deps.feishu)];
	}

	list(): ConnectorSummary[] {
		return this.#drivers.map((driver) => driver.summary());
	}

	/** The driver for an id, or undefined when the page asked for one that does not exist. */
	driver(id: string): ConnectorDriver | undefined {
		return this.#drivers.find((driver) => driver.id === id);
	}
}
