// The Feishu connector's own state on disk.
//
//   ~/.milo/agent/feishu/config.json     app credentials and switches
//   ~/.milo/agent/feishu/bindings.json   which chat drives which session
//
// Both are written atomically (temp file, then rename): the server may be killed
// mid-write, and a half-written credential file would keep the connector down.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { FeishuBinding, FeishuConfig, FeishuConfigPatch } from "../../contract/feishu.ts";

/** Everything off: the connector does nothing until an app id and secret exist. */
export const DEFAULT_CONFIG: FeishuConfig = {
	appId: "",
	appSecret: "",
	projectPath: "",
	groupPolicy: "mention",
	streamingCard: true,
	approvalCards: true,
	enabled: false,
	larkUserToken: "",
	larkRefreshToken: "",
	redirectUri: "",
};

function readJson<T>(path: string): T | null {
	if (!existsSync(path)) return null;
	try {
		return JSON.parse(readFileSync(path, "utf8")) as T;
	} catch {
		return null;
	}
}

function writeJson(path: string, value: unknown): void {
	mkdirSync(dirname(path), { recursive: true });
	const temporary = `${path}.tmp`;
	writeFileSync(temporary, JSON.stringify(value, null, 2), "utf8");
	renameSync(temporary, path);
}

/** Trimmed strings from a file or a patch; anything else falls back to the default. */
function text(value: unknown, fallback: string): string {
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
	return typeof value === "boolean" ? value : fallback;
}

/** Credentials and switches, plus the chat bindings that survive a restart. */
export class FeishuStore {
	readonly #root: string;
	readonly #configPath: string;
	readonly #bindingsPath: string;

	constructor(agentDir = getAgentDir()) {
		this.#root = join(agentDir, "feishu");
		this.#configPath = join(this.#root, "config.json");
		this.#bindingsPath = join(this.#root, "bindings.json");
	}

	config(): FeishuConfig {
		const stored = readJson<Partial<FeishuConfig>>(this.#configPath);
		if (!stored) return { ...DEFAULT_CONFIG };
		return {
			appId: text(stored.appId, ""),
			appSecret: text(stored.appSecret, ""),
			projectPath: text(stored.projectPath, ""),
			groupPolicy: stored.groupPolicy === "all" ? "all" : "mention",
			streamingCard: flag(stored.streamingCard, true),
			approvalCards: flag(stored.approvalCards, true),
			enabled: flag(stored.enabled, false),
			larkUserToken: "",
			larkRefreshToken: "",
			redirectUri: text(stored.redirectUri, ""),
		};
	}

	/**
	 * Merge a patch. An empty `appSecret` keeps the stored one, so the page can save
	 * the other fields without the secret ever travelling back to the browser.
	 */
	save(patch: FeishuConfigPatch): FeishuConfig {
		const current = this.config();
		const next: FeishuConfig = {
			appId: patch.appId === undefined ? current.appId : patch.appId.trim(),
			appSecret: patch.appSecret === undefined || patch.appSecret.length === 0 ? current.appSecret : patch.appSecret.trim(),
			projectPath: patch.projectPath === undefined ? current.projectPath : patch.projectPath.trim(),
			groupPolicy: patch.groupPolicy ?? current.groupPolicy,
			streamingCard: patch.streamingCard ?? current.streamingCard,
			approvalCards: patch.approvalCards ?? current.approvalCards,
			enabled: patch.enabled ?? current.enabled,
			// Tokens live in `lark-user.json`, not here; a save keeps them as they are.
			larkUserToken: "",
			larkRefreshToken: "",
			redirectUri: patch.redirectUri === undefined ? current.redirectUri : patch.redirectUri.trim(),
		};
		writeJson(this.#configPath, next);
		return next;
	}

	bindings(): FeishuBinding[] {
		const stored = readJson<{ bindings?: unknown }>(this.#bindingsPath);
		const rows = Array.isArray(stored?.bindings) ? stored.bindings : [];
		return rows.filter((row): row is FeishuBinding => {
			if (typeof row !== "object" || row === null) return false;
			const entry = row as Partial<FeishuBinding>;
			return typeof entry.bindingKey === "string" && typeof entry.sessionId === "string";
		});
	}

	saveBindings(bindings: FeishuBinding[]): void {
		writeJson(this.#bindingsPath, { bindings });
	}
}
