"use client";

/**
 * Panel UI state (open / width / maximized) and access to the preload API.
 *
 * Why a module-level store instead of a React context: the panel is mounted at the
 * outermost layout so it survives conversation switches, while the toggle button lives
 * in the conversation header. A context would have to be threaded through the whole
 * tree; `useSyncExternalStore` keeps the two ends independent.
 *
 * Only "does the human want the panel, and how wide" lives here. Tabs, URLs and loading
 * state belong to the main process and arrive through `onStateChange`; duplicating them
 * here would create a second source of truth.
 */

import { useSyncExternalStore } from "react";

import type { BrowserApi, BrowserRect, BrowserState } from "../src/types.ts";
import { DEFAULT_PANEL_STORAGE_KEY } from "./defaults.ts";

export const BROWSER_PANEL_DEFAULT_WIDTH = 520;
export const BROWSER_PANEL_MIN_WIDTH = 360;
export const BROWSER_PANEL_MAX_WIDTH = 960;

/**
 * Empty rectangle: width/height 0 tells the main process to collapse the native view.
 *
 * It only affects visibility, never destroys tabs: collapsing the panel keeps the pages
 * alive. Use `tabs.closeAll()` when the pages must actually be released.
 */
export const BROWSER_HIDDEN_RECT: BrowserRect = {
	x: 0,
	y: 0,
	width: 0,
	height: 0,
	visible: false,
};

export interface BrowserUiState {
	/** The user wants the panel visible; an agent's `browser_open` also sets this. */
	open: boolean;
	/** Sidebar width in px; kept while maximized and restored afterwards. */
	width: number;
	/** Temporarily fills the content area. */
	maximized: boolean;
}

const INITIAL: BrowserUiState = {
	open: false,
	width: BROWSER_PANEL_DEFAULT_WIDTH,
	maximized: false,
};

function clampWidth(value: number): number {
	if (!Number.isFinite(value)) return BROWSER_PANEL_DEFAULT_WIDTH;
	return Math.min(BROWSER_PANEL_MAX_WIDTH, Math.max(BROWSER_PANEL_MIN_WIDTH, Math.round(value)));
}

function readPersisted(storageKey: string): Pick<BrowserUiState, "width" | "maximized"> {
	try {
		if (typeof window === "undefined") return { width: INITIAL.width, maximized: INITIAL.maximized };
		const raw = window.localStorage.getItem(storageKey);
		if (!raw) return { width: INITIAL.width, maximized: INITIAL.maximized };
		const parsed = JSON.parse(raw) as { width?: number; maximized?: boolean };
		return {
			width: clampWidth(Number(parsed.width)),
			maximized: Boolean(parsed.maximized),
		};
	} catch {
		return { width: INITIAL.width, maximized: INITIAL.maximized };
	}
}

export interface BrowserUiStore {
	get(): BrowserUiState;
	subscribe(listener: () => void): () => void;
	open(): void;
	close(): void;
	toggle(): void;
	/** Drag-resize; clamped to [360, 960] and leaves maximized mode. */
	setWidth(width: number): void;
	setMaximized(maximized: boolean): void;
	toggleMaximize(): void;
}

export function createBrowserUiStore(storageKey: string = DEFAULT_PANEL_STORAGE_KEY): BrowserUiStore {
	let state: BrowserUiState = { open: INITIAL.open, ...readPersisted(storageKey) };
	const listeners = new Set<() => void>();

	function persist(next: BrowserUiState): void {
		try {
			if (typeof window === "undefined") return;
			window.localStorage.setItem(storageKey, JSON.stringify({ width: next.width, maximized: next.maximized }));
		} catch {
			/* private mode / quota: persistence failure must not break the panel */
		}
	}

	function emit(): void {
		for (const listener of listeners) listener();
	}

	return {
		get: () => state,
		subscribe(listener: () => void): () => void {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		open(): void {
			if (state.open) return;
			state = { ...state, open: true };
			emit();
		},
		close(): void {
			if (!state.open) return;
			state = { ...state, open: false };
			emit();
		},
		toggle(): void {
			state = { ...state, open: !state.open };
			emit();
		},
		setWidth(width: number): void {
			const next = clampWidth(width);
			if (next === state.width) return;
			state = { ...state, width: next, maximized: false };
			persist(state);
			emit();
		},
		setMaximized(maximized: boolean): void {
			if (state.maximized === maximized) return;
			state = { ...state, maximized };
			persist(state);
			emit();
		},
		toggleMaximize(): void {
			const maximized = !state.maximized;
			state = { ...state, maximized };
			persist(state);
			emit();
		},
	};
}

export const browserUiStore = createBrowserUiStore();

/** Server snapshot must be a stable reference, otherwise `useSyncExternalStore` re-renders forever. */
function getServerSnapshot(): BrowserUiState {
	return INITIAL;
}

export function useBrowserUi(store: BrowserUiStore = browserUiStore): BrowserUiState {
	return useSyncExternalStore(store.subscribe, store.get, getServerSnapshot);
}

let injectedApi: BrowserApi | null = null;

/**
 * Injects the preload API for tests or hosts that do not want a window global.
 * `getBrowserApi` checks this first, then `window.agentBrowser.browser`.
 */
export function setBrowserApi(api: BrowserApi | null): void {
	injectedApi = api;
}

/** Preload API of the current shell; null on the web (no native view) and on old shells. */
export function getBrowserApi(): BrowserApi | null {
	if (injectedApi) return injectedApi;
	if (typeof window === "undefined") return null;
	return window.agentBrowser?.browser ?? null;
}

/**
 * Last state broadcast by the main process. Not a source of truth: it exists so a chat
 * request can carry "which tabs are open" without asking the main process again.
 */
let lastBrowserState: BrowserState | null = null;

export function rememberBrowserState(state: BrowserState | null): void {
	lastBrowserState = state;
}

export function getLastBrowserState(): BrowserState | null {
	return lastBrowserState;
}
