import type { BrowserApi } from "../src/types.ts";

declare global {
	interface Window {
		/** Default global a host preload may expose; `setBrowserApi` overrides it. */
		agentBrowser?: {
			browser?: BrowserApi;
		};
	}
}

export {};
