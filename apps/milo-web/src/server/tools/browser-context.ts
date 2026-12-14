// Per-session browser metadata that orients the model without leaking page text.
//
// The page sends a validated payload with each prompt (tabs, sizes, headings).
// The extension appends it to the system prompt for that run, so switching tabs
// or closing the panel takes effect on the next turn without reloading sessions.
import type { InlineExtension } from "@earendil-works/pi-coding-agent";
import { type BrowserContextPayload, buildBrowserContextSection } from "agent-browser";

/** One payload per HostedSession; the store never crosses session boundaries. */
export class BrowserContextStore {
	#payload: BrowserContextPayload | null = null;

	/** Replace the metadata the next run sees; null clears it. */
	set(payload: BrowserContextPayload | null): void {
		this.#payload = payload;
	}

	/** Current metadata, or null when the browser has no tabs. */
	get(): BrowserContextPayload | null {
		return this.#payload;
	}
}

/** Append the current metadata to the system prompt of every run. */
export function createBrowserContextExtension(store: BrowserContextStore): InlineExtension {
	return {
		name: "browser-context",
		factory(pi) {
			pi.on("before_agent_start", (event) => {
				const section = buildBrowserContextSection(store.get());
				if (!section) return undefined;
				// The section starts with blank lines; the prompt is rebuilt for every
				// run, so this is the only place the metadata is added.
				return { systemPrompt: `${event.systemPrompt}${section}` };
			});
		},
	};
}
