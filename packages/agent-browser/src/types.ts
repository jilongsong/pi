/**
 * Wire types shared by the main-process kernel, the preload bridge, the renderer and
 * the agent client.
 *
 * These describe what Electron IPC and the loopback bridge actually send, so they keep
 * the flat shape the kernel already broadcasts (`url` / `title` / `loading` duplicated
 * next to the tab list for older callers). They are not internal model types.
 */

export interface BrowserTabError {
	code: string | number;
	message: string;
	url?: string;
}

export interface BrowserTab {
	id: number;
	url: string;
	title: string;
	/** First favicon reported by `page-favicon-updated`; may be null. */
	favicon: string | null;
	loading: boolean;
	active: boolean;
	canGoBack: boolean;
	canGoForward: boolean;
	error: BrowserTabError | null;
	/** Visible text length sampled after the main document finished loading; null until sampled. */
	chars?: number | null;
	/** First h1/h2 headings, used only to show page structure. */
	headings?: string[];
}

export interface BrowserState {
	/** True while at least one tab exists. */
	open: boolean;
	tabs: BrowserTab[];
	activeTabId: number | null;
	tabCount: number;
	/** True when the renderer reported a non-empty rectangle for the active tab. */
	visible: boolean;
	/** Convenience fields for the active tab; they mirror the tab list. */
	url: string;
	title: string;
	loading: boolean;
	canGoBack: boolean;
	canGoForward: boolean;
	error: BrowserTabError | null;
}

/** Placeholder rectangle reported by the renderer, in CSS pixels relative to the window content area. */
export interface BrowserRect {
	x: number;
	y: number;
	width: number;
	height: number;
	visible: boolean;
}

/** Static frame captured before the native view yields to an overlay. */
export interface BrowserFreeze {
	dataUrl: string;
	width: number;
	height: number;
	tabId: number;
}

/** One-way main-process to renderer command. */
export interface BrowserCommand {
	type: "focus-address";
}

/**
 * Renderer-facing API exposed by the preload factory.
 *
 * The page itself is a native `WebContentsView`, so this object only carries commands
 * and state subscriptions; there is no DOM handle for the rendered page.
 */
export interface BrowserApi {
	isAvailable: boolean;
	open: (url?: string) => Promise<BrowserState | null>;
	close: () => Promise<BrowserState | null>;
	navigate: (url: string) => Promise<BrowserState | null>;
	back: () => Promise<BrowserState | null>;
	/** Undefined only on shells predating this method. */
	forward?: () => Promise<BrowserState | null>;
	reload?: () => Promise<BrowserState | null>;
	getState: () => Promise<BrowserState>;
	setBounds: (rect: BrowserRect) => Promise<BrowserState | null>;
	/** Undefined only on shells predating freeze; callers must fall back to an empty placeholder. */
	freeze?: () => Promise<BrowserFreeze | null>;
	/** Undefined only on shells predating the AI-read switch. */
	setAiRead?: (enabled: boolean) => Promise<{ enabled: boolean } | null>;
	/** Undefined only on shells predating the auto-reveal switch. */
	setAutoReveal?: (enabled: boolean) => Promise<{ enabled: boolean } | null>;
	tabs: {
		open: (url?: string) => Promise<BrowserState | null>;
		close: (tabId: number) => Promise<BrowserState | null>;
		activate: (tabId: number) => Promise<BrowserState | null>;
		closeAll: () => Promise<BrowserState | null>;
		list: () => Promise<BrowserTab[]>;
	};
	onStateChange: (listener: (state: BrowserState) => void) => () => void;
	onShowRequest: (listener: (payload: { url: string }) => void) => () => void;
	/** Undefined only on shells predating main-process shortcut forwarding. */
	onCommand?: (listener: (payload: BrowserCommand) => void) => () => void;
}

/** Address and one-time bearer token of the loopback control bridge. */
export interface BrowserBridgeEndpoint {
	/** Origin without a trailing slash, e.g. `http://127.0.0.1:54321`. */
	url: string;
	token: string;
}
