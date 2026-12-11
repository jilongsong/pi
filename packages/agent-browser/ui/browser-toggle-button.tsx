"use client";

/**
 * "Built-in browser" toggle for a session toolbar.
 *
 * Rendered only when the shell exposes the browser API: the web build has no
 * `WebContentsView`, and a dead button would only confuse.
 *
 * Availability is checked after mount because it comes from `window`; checking during
 * render would make the server and client markup disagree (React hydration mismatch).
 *
 * Collapsing matches the toolbar's X: hide the sidebar and collapse the native view, but
 * keep the tabs. Earlier this called `browser.close()`, which destroyed every page.
 */

import { Globe } from "lucide-react";
import { useEffect, useState } from "react";

import type { BrowserApi } from "../src/types.ts";
import { cn } from "./cn.ts";
import { type BrowserLabels, DEFAULT_LABELS } from "./defaults.ts";
import { BROWSER_HIDDEN_RECT, type BrowserUiStore, browserUiStore, getBrowserApi, useBrowserUi } from "./store.ts";

export interface BrowserToggleButtonProps {
	api?: BrowserApi | null;
	labels?: Partial<BrowserLabels>;
	store?: BrowserUiStore;
}

export function BrowserToggleButton({ api: apiProp, labels: labelOverrides, store = browserUiStore }: BrowserToggleButtonProps) {
	const labels: BrowserLabels = { ...DEFAULT_LABELS, ...labelOverrides };
	const api = apiProp !== undefined ? apiProp : getBrowserApi();
	const ui = useBrowserUi(store);
	const [mounted, setMounted] = useState(false);

	useEffect(() => {
		setMounted(true);
	}, []);

	if (!mounted || !api) return null;

	const active = ui.open;

	return (
		<button
			type="button"
			data-testid="browser-toggle-button"
			aria-pressed={active}
			title={active ? labels.toggleClose : labels.toggleOpen}
			aria-label={active ? labels.toggleClose : labels.toggleOpen}
			onClick={() => {
				if (active) {
					store.close();
					// Hide the view but keep the tabs: reopening shows the same page (same as the panel's X).
					void api.setBounds(BROWSER_HIDDEN_RECT);
					return;
				}
				store.open();
				// No URL: the main process keeps the current page (first open lands on the home page).
				void api.open();
			}}
			className={cn(
				"hidden size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 md:inline-flex",
				active && "bg-muted text-foreground",
			)}
		>
			<Globe className="size-4" aria-hidden="true" />
		</button>
	);
}
