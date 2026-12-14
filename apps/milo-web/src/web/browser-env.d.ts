// The desktop preload exposes this global; a plain browser never sets it, which
// is exactly how the UI decides not to render browser controls.
import type { BrowserApi } from "agent-browser/types";

declare global {
	interface Window {
		agentBrowser?: {
			browser?: BrowserApi;
		};
	}
}

export {};
