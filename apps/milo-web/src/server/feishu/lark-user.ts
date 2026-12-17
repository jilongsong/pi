// The lark MCP server's user identity, kept fresh in one place.
//
// Doc search (`docx_builtin_search`) and anything else that acts as a person need
// a `user_access_token`, which Feishu expires after about two hours. The token
// pair lives in `feishu/lark-user.json`, the MCP launcher reads it, and this file
// refreshes it before it goes stale so the server never starts with a dead one.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

/** Renew this long before expiry: a request can take a while, and clocks drift. */
export const REFRESH_MARGIN_MS = 5 * 60_000;

export type LarkUserTokens = {
	accessToken: string;
	refreshToken?: string;
	/** Epoch milliseconds. Absent when Feishu did not say. */
	expiresAt?: number;
	/** Scope list Feishu granted, for the settings page to show. */
	scope?: string;
};

export function userTokenPath(agentDir = getAgentDir()): string {
	return join(agentDir, "feishu", "lark-user.json");
}

/** True when the access token is gone or close enough to expiry to renew it. */
export function needsRefresh(tokens: LarkUserTokens | null, now = Date.now()): boolean {
	if (!tokens || tokens.accessToken.length === 0) return true;
	if (tokens.expiresAt === undefined) return false;
	return tokens.expiresAt - REFRESH_MARGIN_MS <= now;
}

/** True when the MCP server can start with this token. */
export function usable(tokens: LarkUserTokens | null, now = Date.now()): tokens is LarkUserTokens {
	return tokens !== null && tokens.accessToken.length > 0 && !needsRefresh(tokens, now);
}

export class LarkUserStore {
	readonly #path: string;

	constructor(agentDir = getAgentDir()) {
		this.#path = userTokenPath(agentDir);
	}

	read(): LarkUserTokens | null {
		if (!existsSync(this.#path)) return null;
		try {
			const parsed = JSON.parse(readFileSync(this.#path, "utf8")) as Partial<LarkUserTokens>;
			if (typeof parsed.accessToken !== "string" || parsed.accessToken.length === 0) return null;
			return {
				accessToken: parsed.accessToken,
				...(typeof parsed.refreshToken === "string" && parsed.refreshToken.length > 0
					? { refreshToken: parsed.refreshToken }
					: {}),
				...(typeof parsed.expiresAt === "number" ? { expiresAt: parsed.expiresAt } : {}),
				...(typeof parsed.scope === "string" ? { scope: parsed.scope } : {}),
			};
		} catch {
			return null;
		}
	}

	/** Write the pair atomically: the launcher reads this file at process start. */
	write(tokens: LarkUserTokens): void {
		mkdirSync(dirname(this.#path), { recursive: true });
		const temporary = `${this.#path}.tmp`;
		writeFileSync(temporary, JSON.stringify(tokens, null, 2), "utf8");
		renameSync(temporary, this.#path);
	}

	clear(): void {
		if (existsSync(this.#path)) writeFileSync(this.#path, "{}", "utf8");
	}

	/** What the settings page shows without the token itself. */
	describe(now = Date.now()): { present: boolean; expiresAt?: number; expired: boolean; scope?: string } {
		const tokens = this.read();
		if (!tokens) return { present: false, expired: false };
		return {
			present: true,
			...(tokens.expiresAt ? { expiresAt: tokens.expiresAt } : {}),
			expired: needsRefresh(tokens, now),
			...(tokens.scope ? { scope: tokens.scope } : {}),
		};
	}
}
