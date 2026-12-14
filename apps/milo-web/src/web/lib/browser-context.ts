// Browser metadata attached to the next prompt.
//
// Only metadata (tabs, titles, sizes) is sent. Page text is read separately by
// the browser tools. Closing the panel clears this even if tabs stay alive.
import { type BrowserContextPayload, toBrowserContextPayload } from "agent-browser";
import { browserUiStore, getLastBrowserState } from "agent-browser/ui";

export function currentBrowserContext(): BrowserContextPayload | null {
	if (!browserUiStore.get().open) return null;
	return toBrowserContextPayload(getLastBrowserState());
}
