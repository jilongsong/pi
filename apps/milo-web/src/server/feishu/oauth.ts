// The QR-friendly half of getting a user identity: Feishu's own authorization page.
//
// Feishu has no device-code flow, so the browser has to sit in the middle: we open
// the authorize URL (that page shows a QR code for the phone to scan), Feishu
// redirects back to a URL this server serves, and the code in that redirect is
// exchanged for a token pair. Scanning is Feishu's login UI, not something this
// file draws.
//
// The redirect URI must be registered in the app's console and must point at this
// machine (`http://127.0.0.1:<port>/…`), because the browser that follows the
// redirect is the one on the desktop.
import { randomBytes } from "node:crypto";

/** A state may be redeemed once and only for ten minutes. */
const STATE_TTL_MS = 10 * 60_000;

/** Where Feishu sends the browser back to. `redirectUri` is what the app registered. */
export function authorizeUrl(input: { appId: string; redirectUri: string; state: string; domain?: string }): string {
	const url = new URL(`${input.domain ?? "https://open.feishu.cn"}/open-apis/authen/v1/index`);
	url.searchParams.set("app_id", input.appId);
	url.searchParams.set("redirect_uri", input.redirectUri);
	url.searchParams.set("state", input.state);
	return url.toString();
}

/**
 * One-time states for the redirect. Feishu echoes the state back untouched, so a
 * value this server never issued means the callback did not come from a flow it
 * started — which is the only check that keeps a stranger's code out.
 */
export class OauthStates {
	readonly #issued = new Map<string, number>();
	readonly #ttl: number;

	constructor(ttl = STATE_TTL_MS) {
		this.#ttl = ttl;
	}

	start(now = Date.now()): string {
		const state = randomBytes(16).toString("hex");
		this.#prune(now);
		this.#issued.set(state, now);
		return state;
	}

	/** True when the state was issued by us and not redeemed yet; redeeming removes it. */
	consume(state: string, now = Date.now()): boolean {
		const issuedAt = this.#issued.get(state);
		if (issuedAt === undefined) return false;
		this.#issued.delete(state);
		return now - issuedAt <= this.#ttl;
	}

	#prune(now: number): void {
		for (const [state, issuedAt] of this.#issued) {
			if (now - issuedAt > this.#ttl) this.#issued.delete(state);
		}
	}
}

/** What the browser lands on. Kept tiny: it is not part of the app's UI. */
export function callbackPage(ok: boolean, message: string): string {
	const title = ok ? "授权完成" : "授权失败";
	const color = ok ? "#248a3d" : "#c0341d";
	return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:15px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;margin:0;display:grid;place-items:center;height:100vh;background:#fafafa;color:#1c1c1e}
main{text-align:center;padding:32px 40px;border-radius:16px;background:#fff;box-shadow:0 8px 32px rgb(0 0 0/.08)}
h1{font-size:17px;margin:0 0 8px;color:${color}}p{margin:0;color:#6b6b70;font-size:13px}</style></head>
<body><main><h1>${title}</h1><p>${message}</p><p style="margin-top:12px">可以关掉这个页面了。</p></main></body></html>`;
}
