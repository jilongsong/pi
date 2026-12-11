"use client";

/**
 * In-app browser panel, docked on the right by default.
 *
 * Shape: by default it sits next to the content area (520px, drag the left edge to
 * resize) so the chat narrows instead of being covered; "fill window" temporarily
 * expands it. Width and fill preference are persisted in localStorage.
 *
 * Layout, top to bottom (same as Chrome): tab strip -> toolbar -> content area.
 * The actual page is rendered by the main process in a `WebContentsView` that floats
 * above the placeholder div. A new tab (no URL yet) hides the view and lets
 * `NewTabPage` draw the search field.
 *
 * Three details that must stay correct:
 *   1. **Bounds follow layout**: the placeholder reports its rect through
 *      ResizeObserver + window resize. The native view does not participate in CSS
 *      layout, so nothing else will reposition it after a resize, collapse or zoom.
 *   2. **Collapse to zero when invisible**: the view ignores z-index; leaving it visible
 *      after the panel closes would keep covering the app.
 *   3. **Yield the new-tab page**: with an empty URL the view must collapse, otherwise
 *      clicking "+" shows a blank rectangle instead of the new-tab page.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import type { BrowserApi, BrowserState } from "../src/types.ts";
import { resolveOmniboxInput } from "../src/core/omnibox.ts";
import { BrowserTabStrip } from "./browser-tab-strip.tsx";
import { BrowserToolbar } from "./browser-toolbar.tsx";
import { NewTabPage } from "./new-tab-page.tsx";
import { cn } from "./cn.ts";
import {
	BROWSER_HIDDEN_RECT,
	type BrowserUiStore,
	browserUiStore,
	getBrowserApi,
	rememberBrowserState,
	useBrowserUi,
} from "./store.ts";
import {
	type BrowserLabels,
	DEFAULT_LABELS,
	type NewTabBranding,
	type NewTabShortcut,
	aiReadPreference,
	autoRevealPreference,
} from "./defaults.ts";
import type { BooleanPreference } from "./preferences.ts";

const HOME_URL = "about:blank";

export interface BrowserWindowProps {
	/** Preload API; defaults to `window.agentBrowser.browser` (or `setBrowserApi`). */
	api?: BrowserApi | null;
	/**
	 * Hide the native view because an overlay (settings dialog, dropdown, drawer) covers
	 * the panel. The view is a main-process layer and ignores z-index, so the host has to
	 * say when it must step aside.
	 */
	suppressed?: boolean;
	labels?: Partial<BrowserLabels>;
	branding?: NewTabBranding;
	shortcuts?: NewTabShortcut[];
	/** Search URL prefix used when the omnibox input is not an address. */
	searchBase?: string;
	preferences?: { aiRead?: BooleanPreference; autoReveal?: BooleanPreference };
	/** Custom store for a second panel or for tests; defaults to the module singleton. */
	store?: BrowserUiStore;
}

export function BrowserWindow({
	api: apiProp,
	suppressed = false,
	labels: labelOverrides,
	branding,
	shortcuts,
	searchBase,
	preferences,
	store = browserUiStore,
}: BrowserWindowProps) {
	const api = apiProp !== undefined ? apiProp : getBrowserApi();
	const labels: BrowserLabels = { ...DEFAULT_LABELS, ...labelOverrides };
	const aiRead = preferences?.aiRead ?? aiReadPreference;
	const autoReveal = preferences?.autoReveal ?? autoRevealPreference;

	const ui = useBrowserUi(store);
	const [state, setState] = useState<BrowserState | null>(null);
	const [address, setAddress] = useState("");
	/** Static frame used while the native view yields. */
	const [frozen, setFrozen] = useState<string | null>(null);
	/** Last successful freeze: fallback when a new capture fails (stale is better than blank). */
	const lastFrozenRef = useRef<string | null>(null);

	const hostRef = useRef<HTMLDivElement | null>(null);
	const addressRef = useRef<HTMLInputElement | null>(null);
	const editingRef = useRef(false);
	/**
	 * Epoch of the main-process broadcasts. `getState` is an async reply and may arrive
	 * after a newer broadcast; the epoch lets us drop the stale snapshot.
	 */
	const stateEpochRef = useRef(0);
	/** Previous tab count (null = unknown): detects the moment the last tab is closed. */
	const lastTabCountRef = useRef<number | null>(null);

	/** Any overlay open: the native view must yield or it covers the overlay. */
	const open = ui.open && Boolean(api);
	const yielding = suppressed;
	const maximized = ui.maximized;

	const tabs = state?.tabs ?? [];
	const activeTab = tabs.find((tab) => tab.id === state?.activeTabId) ?? null;
	/**
	 * Shortcuts only need the id: depending on the tab object would reattach listeners on
	 * every broadcast (each broadcast produces a new object).
	 */
	const activeTabId = state?.activeTabId ?? null;
	/** New tab: no active tab / not navigated yet / about:blank. */
	const showNewTab = !activeTab || !activeTab.url || activeTab.url === "about:blank";
	/** Whether the native view should be visible: open, not yielding, and not a new tab. */
	const showView = open && !yielding && !showNewTab;

	/**
	 * Applies main-process state locally and collapses the panel when the last tab is
	 * closed (Chrome's "closing the last tab closes the window").
	 *
	 * The test is "previous > 0 and now 0", not `tabCount === 0`: right after the panel
	 * opens the local snapshot can still be 0 while the main process is creating a tab, and
	 * a plain check would close the panel the user just opened. `previous` is null on the
	 * first snapshot, which is also skipped.
	 */
	const applyState = useCallback(
		(next: BrowserState) => {
			setState(next);
			// Keep a snapshot so a chat request can include "which tabs are open" without
			// asking the main process first.
			rememberBrowserState(next);
			if (!editingRef.current) setAddress(next.url ?? "");

			const previous = lastTabCountRef.current;
			lastTabCountRef.current = next.tabCount;
			if (previous !== null && previous > 0 && next.tabCount === 0) {
				store.close();
			}
		},
		[store],
	);

	// Subscribe to main-process state / agent open requests. The window is permanent, so
	// this effect runs once per API instance.
	useEffect(() => {
		if (!api) return;

		const offState = api.onStateChange((next) => {
			stateEpochRef.current += 1;
			applyState(next);
		});
		// An agent's browser_open broadcasts: expand the panel so the user sees what is browsed.
		const offShow = api.onShowRequest(() => {
			store.open();
		});
		// Ctrl+L inside the page is caught by the main process (the renderer never sees it).
		const offCommand =
			typeof api.onCommand === "function"
				? api.onCommand((payload) => {
						if (payload?.type !== "focus-address") return;
						addressRef.current?.focus();
						addressRef.current?.select();
					})
				: () => {};

		// AI-read authorization: push it from the panel host, which stays mounted across
		// view switches. Pushing from the context bar would miss changes while it is unmounted.
		// Old shells may not implement it: warn once when the user enables it, otherwise the
		// switch would look on while the main process keeps treating it as off.
		let warnedUnsupported = false;
		const pushAiRead = (next: boolean) => {
			if (typeof api.setAiRead === "function") {
				void api.setAiRead(next).catch(() => {});
				return;
			}
			if (next && !warnedUnsupported) {
				warnedUnsupported = true;
				console.warn("[agent-browser] this shell does not support AI read authorization; the switch has no effect");
			}
		};

		pushAiRead(aiRead.read());
		const offAiRead = aiRead.subscribe(pushAiRead);

		// Auto-reveal: same push path, only affects the tool layer's revealOnly /open.
		const pushAutoReveal = (next: boolean) => {
			if (typeof api.setAutoReveal === "function") {
				void api.setAutoReveal(next).catch(() => {});
			}
		};
		pushAutoReveal(autoReveal.read());
		const offAutoReveal = autoReveal.subscribe(pushAutoReveal);

		const epoch = stateEpochRef.current;
		void api
			.getState()
			.then((initial) => {
				// A newer broadcast arrived while this reply was in flight: the broadcast wins.
				if (stateEpochRef.current !== epoch) return;
				applyState(initial);
			})
			.catch(() => {
				/* older shells may not implement getState */
			});

		return () => {
			offState();
			offShow();
			offCommand();
			offAiRead();
			offAutoReveal();
		};
	}, [api, applyState, aiRead, autoReveal, store]);

	// Re-fetch state on every collapse -> expand: tabs may have been closed (by the user or
	// an agent) while collapsed, so the local snapshot would be stale.
	useEffect(() => {
		if (!open || !api) return;
		const epoch = stateEpochRef.current;
		void api
			.getState()
			.then((next) => {
				if (stateEpochRef.current !== epoch) return;
				applyState(next);
			})
			.catch(() => {
				/* older shells may not implement getState */
			});
	}, [open, api, applyState]);

	// Outside editing, the address bar follows the active tab's real URL.
	useEffect(() => {
		if (!editingRef.current) setAddress(activeTab?.url ?? "");
		// A different page invalidates the frozen frame.
		lastFrozenRef.current = null;
	}, [activeTab?.url, activeTab?.id]);

	// Placeholder rect -> main-process setBounds.
	useEffect(() => {
		if (!api) return;

		if (!showView) {
			// Yielding (overlay open): capture a static frame first, then collapse the view.
			// The order matters: once the view is hidden, capturePage can only return blank.
			if (yielding && !showNewTab) {
				let cancelled = false;
				void (async () => {
					const shot = typeof api.freeze === "function" ? await api.freeze().catch(() => null) : null;
					if (cancelled) return;
					if (shot?.dataUrl) {
						lastFrozenRef.current = shot.dataUrl;
						setFrozen(shot.dataUrl);
					} else {
						// Capture failed (navigation in flight / tab switch): reuse the previous frame.
						setFrozen(lastFrozenRef.current);
					}
					await api.setBounds(BROWSER_HIDDEN_RECT).catch(() => {});
				})();
				return () => {
					cancelled = true;
				};
			}

			// New tab / panel closed: there is DOM content or nothing visible to keep.
			setFrozen(null);
			void api.setBounds(BROWSER_HIDDEN_RECT);
			return;
		}

		setFrozen(null);
		const element = hostRef.current;
		if (!element) return;

		let frame = 0;
		let settleTimer = 0;

		const flush = () => {
			frame = 0;
			const rect = element.getBoundingClientRect();
			// Round each edge, then derive width/height. Rounding left and width separately
			// makes the right edge differ by 1px at fractional widths, exposing a sliver of
			// the old page next to the native view.
			const left = Math.round(rect.left);
			const top = Math.round(rect.top);
			const right = Math.round(rect.left + rect.width);
			const bottom = Math.round(rect.top + rect.height);
			const width = Math.max(0, right - left);
			const height = Math.max(0, bottom - top);
			void api.setBounds({
				x: left,
				y: top,
				width,
				height,
				visible: width > 0 && height > 0,
			});
		};
		const schedule = () => {
			if (frame) return;
			frame = requestAnimationFrame(flush);
		};

		// Re-measure after layout settles: DOM placement can trail rAF by a frame on window
		// or sidebar changes, and ResizeObserver alone can stop at an intermediate value.
		const scheduleSettle = () => {
			window.clearTimeout(settleTimer);
			settleTimer = window.setTimeout(schedule, 120);
		};
		const onLayoutChange = () => {
			schedule();
			scheduleSettle();
		};

		flush();
		const observer = new ResizeObserver(onLayoutChange);
		observer.observe(element);
		window.addEventListener("resize", onLayoutChange);

		return () => {
			if (frame) cancelAnimationFrame(frame);
			window.clearTimeout(settleTimer);
			observer.disconnect();
			window.removeEventListener("resize", onLayoutChange);
			// Do NOT collapse the view here: React runs cleanup before the next effect, and
			// collapsing would make the following yield branch capture a 0x0 blank. Collapse
			// is handled by the yield branch above and by unmount.
		};
	}, [api, showView, yielding, showNewTab, ui.width, maximized]);

	// Warm the capture pipeline: after the page settles, take one frame in the background
	// so the first real freeze (when an overlay opens) does not pay the cold cost
	// (~440ms measured; ~50ms median afterwards).
	//
	// This only warms; it does not reuse the frame immediately, because an old scroll
	// position would visibly jump when the overlay closes.
	useEffect(() => {
		if (!showView || !api) return;
		if (typeof api.freeze !== "function") return;

		const timer = window.setTimeout(() => {
			void api
				.freeze?.()
				.then((shot) => {
					if (shot?.dataUrl) lastFrozenRef.current = shot.dataUrl;
				})
				.catch(() => {});
		}, 1_500);

		return () => window.clearTimeout(timer);
	}, [showView, api, activeTab?.url]);

	// Collapse the view on unmount: it does not disappear with the DOM node.
	useEffect(() => {
		return () => {
			void api?.setBounds(BROWSER_HIDDEN_RECT);
		};
	}, [api]);

	// Chrome shortcuts: Ctrl+T new tab / Ctrl+W close tab / Ctrl+L focus address bar.
	//
	// The guard cannot be `showView`: the native view is collapsed on the new-tab page and
	// while yielding, yet "Ctrl+T / Ctrl+L on a new tab" is exactly when they are used.
	// Correct condition: panel open (the keyboard belongs to the browser) and not yielding
	// (do not steal keys while the user is in a dialog or menu). When focus is inside the
	// page the renderer never sees keydown; the main process handles it via
	// before-input-event.
	useEffect(() => {
		if (!open || yielding || !api) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (!(event.ctrlKey || event.metaKey)) return;
			// Same rule as the main process: Ctrl+Shift+* goes back to the page.
			if (event.shiftKey) return;
			const key = event.key.toLowerCase();
			if (key === "t") {
				event.preventDefault();
				void api.tabs.open();
			} else if (key === "w" && activeTabId != null) {
				event.preventDefault();
				void api.tabs.close(activeTabId);
			} else if (key === "l") {
				event.preventDefault();
				// Chrome behavior: focus and select so typing replaces the old address.
				addressRef.current?.focus();
				addressRef.current?.select();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [open, yielding, activeTabId, api]);

	const navigate = useCallback(
		(raw: string) => {
			const target = resolveOmniboxInput(raw, searchBase);
			if (!api || !target) return;
			// Leaving edit mode lets the address bar follow the real URL again.
			editingRef.current = false;
			void api.navigate(target);
		},
		[api, searchBase],
	);

	const handleAddressChange = useCallback((value: string) => {
		// Any user input enters edit mode; otherwise the navigation broadcast overwrites it.
		editingRef.current = true;
		setAddress(value);
	}, []);

	const handleCloseBrowser = useCallback(() => {
		store.close();
		// Collapse the sidebar but keep the tabs: reopening shows the same page.
		void api?.setBounds(BROWSER_HIDDEN_RECT);
	}, [api, store]);

	const openExternal = useCallback(() => {
		if (!activeTab?.url) return;
		// The main window's setWindowOpenHandler hands external addresses to the system browser.
		window.open(activeTab.url, "_blank", "noopener,noreferrer");
	}, [activeTab?.url]);

	/** Drag the left edge: left widens, right narrows (lock cursor and selection while dragging). */
	const handleResizeStart = useCallback(
		(event: React.MouseEvent<HTMLDivElement>) => {
			if (maximized) return;
			event.preventDefault();
			const startX = event.clientX;
			const startWidth = ui.width;

			const onMove = (moveEvent: MouseEvent) => {
				store.setWidth(startWidth + (startX - moveEvent.clientX));
			};
			const onUp = () => {
				window.removeEventListener("mousemove", onMove);
				window.removeEventListener("mouseup", onUp);
				document.body.style.cursor = "";
				document.body.style.userSelect = "";
			};

			document.body.style.cursor = "col-resize";
			document.body.style.userSelect = "none";
			window.addEventListener("mousemove", onMove);
			window.addEventListener("mouseup", onUp);
		},
		[maximized, ui.width, store],
	);

	if (!open) return null;

	const errorText = activeTab?.error ? String(activeTab.error.message || labels.loadFailed) : "";

	return (
		<div
			data-testid="browser-window"
			data-mode={maximized ? "maximized" : "sidebar"}
			// Sidebar: a flex sibling, so the main area narrows (it is not an absolute overlay).
			// Maximized: takes the remaining width; the host removes the main area.
			//
			// The sidebar participates in shrinking (not shrink-0): browser and conversation
			// compete for the same row, and a fixed 520px would squeeze the conversation to zero
			// on narrow windows. The 45% floor lets the browser give width back first; ui.width
			// remains the desired width and is only used when there is room.
			className={cn(
				"relative flex h-full min-h-0 flex-col border-l bg-background",
				maximized ? "flex-1" : "shrink min-w-[min(360px,45%)]",
			)}
			style={maximized ? undefined : { width: `${ui.width}px` }}
		>
			{/* Left drag handle: 8px hit area, 1px visual border (DevTools feel). */}
			{!maximized && (
				<div
					role="separator"
					aria-orientation="vertical"
					aria-label={labels.resizePanel}
					data-testid="browser-resize-handle"
					onMouseDown={handleResizeStart}
					onDoubleClick={() => store.toggleMaximize()}
					className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize hover:bg-primary/20"
				/>
			)}

			<BrowserTabStrip
				tabs={tabs}
				activeTabId={state?.activeTabId ?? null}
				onActivate={(tabId) => void api?.tabs.activate(tabId)}
				onClose={(tabId) => void api?.tabs.close(tabId)}
				onNewTab={() => void api?.tabs.open()}
				// Explicit destroy of every tab (with confirmation inside the strip); collapsing does not go here.
				onCloseAll={() => void api?.tabs.closeAll()}
				labels={labels}
			/>

			<BrowserToolbar
				activeTab={activeTab}
				address={address}
				inputRef={addressRef}
				onAddressChange={handleAddressChange}
				onEditingChange={(editing) => {
					editingRef.current = editing;
					// On blur, snap back to the real URL (the user may have typed half an address).
					if (!editing) setAddress(activeTab?.url ?? "");
				}}
				onSubmit={(value) => navigate(value)}
				onBack={() => void api?.back()}
				onForward={() => void api?.forward?.()}
				onReload={() => void api?.reload?.()}
				onHome={() => navigate(HOME_URL)}
				onOpenExternal={openExternal}
				maximized={maximized}
				onToggleMaximize={() => store.toggleMaximize()}
				onCloseBrowser={handleCloseBrowser}
				labels={labels}
				preferences={{ aiRead }}
			/>

			<div className="relative min-h-0 flex-1">
				{/* View placeholder: the main-process WebContentsView covers exactly this box. */}
				<div ref={hostRef} data-testid="browser-content-host" className="absolute inset-0" />

				{/* While yielding, a static frame keeps the panel from turning white. */}
				{frozen && !showNewTab && (
					<img
						data-testid="browser-freeze"
						src={frozen}
						alt=""
						draggable={false}
						className="pointer-events-none absolute inset-0 h-full w-full object-cover object-top"
					/>
				)}

				{showNewTab && (
					<div className="absolute inset-0">
						<NewTabPage onNavigate={navigate} labels={labels} shortcuts={shortcuts} branding={branding} />
					</div>
				)}

				{errorText && (
					<div
						data-testid="browser-error-banner"
						className={cn(
							"absolute bottom-3 left-1/2 max-w-[80%] -translate-x-1/2 rounded-md border border-destructive/40",
							"bg-background/95 px-3 py-1.5 text-[11px] text-destructive shadow-sm",
						)}
					>
						{errorText}
					</div>
				)}
			</div>
		</div>
	);
}
