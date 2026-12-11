/**
 * React shell for the browser panel.
 *
 * The page itself is a main-process `WebContentsView`; these components only draw the
 * Chrome-style frame, report the placeholder rectangle and forward commands to the
 * preload API. Styling uses Tailwind classes plus the host's design tokens
 * (`bg-background`, `text-muted-foreground`, ...), so the host must scan this folder
 * with its Tailwind `@source` directive.
 */

export { BrowserContextBar } from "./browser-context-bar.tsx";
export type { BrowserContextBarProps } from "./browser-context-bar.tsx";
export { BrowserTabStrip } from "./browser-tab-strip.tsx";
export type { BrowserTabStripProps } from "./browser-tab-strip.tsx";
export { BrowserToggleButton } from "./browser-toggle-button.tsx";
export type { BrowserToggleButtonProps } from "./browser-toggle-button.tsx";
export { BrowserToolbar } from "./browser-toolbar.tsx";
export type { BrowserToolbarProps } from "./browser-toolbar.tsx";
export { BrowserWindow } from "./browser-window.tsx";
export type { BrowserWindowProps } from "./browser-window.tsx";
export { cn } from "./cn.ts";
export {
	aiReadPreference,
	autoRevealPreference,
	type BrowserLabels,
	DEFAULT_LABELS,
	DEFAULT_PANEL_STORAGE_KEY,
	DEFAULT_SEARCH_BASE,
	type NewTabBranding,
	type NewTabShortcut,
} from "./defaults.ts";
export { NewTabPage } from "./new-tab-page.tsx";
export type { NewTabPageProps } from "./new-tab-page.tsx";
export { type BooleanPreference, createBooleanPreference } from "./preferences.ts";
export {
	BROWSER_HIDDEN_RECT,
	BROWSER_PANEL_DEFAULT_WIDTH,
	BROWSER_PANEL_MAX_WIDTH,
	BROWSER_PANEL_MIN_WIDTH,
	type BrowserUiState,
	type BrowserUiStore,
	browserUiStore,
	createBrowserUiStore,
	getBrowserApi,
	getLastBrowserState,
	rememberBrowserState,
	setBrowserApi,
	useBrowserUi,
} from "./store.ts";
export type {
	BrowserApi,
	BrowserBridgeEndpoint,
	BrowserCommand,
	BrowserFreeze,
	BrowserRect,
	BrowserState,
	BrowserTab,
	BrowserTabError,
} from "../src/types.ts";
