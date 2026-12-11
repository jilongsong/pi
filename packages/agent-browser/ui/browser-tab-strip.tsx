"use client";

/**
 * Chrome-style tab strip.
 *
 * Width budget: inactive tabs are sacrificed first (down to 56px, icon only, title
 * available on hover); the active tab never shrinks. When even that does not fit, only
 * the tab area scrolls; "+" and "close all" stay outside the scroll container.
 *
 * Two details of the close button:
 *   1. It appears only on the active or hovered tab (Chrome does the same; a row of X
 *      icons is noisy);
 *   2. `onMouseDown` prevents default and stops propagation, otherwise clicking X first
 *      activates the tab and then closes it.
 *
 * "Close all" is the explicit destroy path: collapsing the panel only hides the native
 * view, so releasing `webContents` must go through here, with a confirmation step. It is
 * rendered only while more than one tab exists.
 */

import { Globe, Loader2, Plus, SquareX, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { BrowserTab } from "../src/types.ts";
import { cn } from "./cn.ts";
import type { BrowserLabels } from "./defaults.ts";

export interface BrowserTabStripProps {
	tabs: BrowserTab[];
	activeTabId: number | null;
	onActivate: (tabId: number) => void;
	onClose: (tabId: number) => void;
	onNewTab: () => void;
	/** Explicit "close all" (after confirmation); omit to hide the entry. */
	onCloseAll?: () => void;
	labels: BrowserLabels;
}

/** Tab title: title, then host, then a generic label. */
function tabLabel(tab: BrowserTab, labels: BrowserLabels): string {
	if (tab.title?.trim()) return tab.title.trim();
	if (tab.url) {
		try {
			return new URL(tab.url).host || tab.url;
		} catch {
			return tab.url;
		}
	}
	return labels.newTabTitle;
}

interface BrowserTabItemProps {
	tab: BrowserTab;
	active: boolean;
	onActivate: (tabId: number) => void;
	onClose: (tabId: number) => void;
	labels: BrowserLabels;
}

/** One tab: left click activates, middle click closes, X closes. */
function BrowserTabItem({ tab, active, onActivate, onClose, labels }: BrowserTabItemProps) {
	return (
		<div
			role="tab"
			aria-selected={active}
			data-testid={`browser-tab-${tab.id}`}
			// When space runs out the title is truncated: it must still be readable on hover.
			title={tabLabel(tab, labels)}
			onMouseDown={(event) => {
				if (event.button === 1) {
					event.preventDefault();
					onClose(tab.id);
					return;
				}
				if (event.button === 0) onActivate(tab.id);
			}}
			className={cn(
				// The strip is a horizontal scroller: inactive tabs shrink first (down to icon + close),
				// the active tab keeps its full title (`shrink-0`). The rest scrolls.
				"group relative flex h-8 max-w-[200px] basis-[172px] cursor-default select-none items-center gap-1.5 rounded-t-lg px-2 text-xs transition-colors",
				active
					? "min-w-[128px] shrink-0 bg-background text-foreground shadow-sm"
					: "min-w-[56px] [flex-shrink:1000] text-muted-foreground hover:bg-muted/80",
			)}
		>
			{tab.loading ? (
				<Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
			) : tab.favicon ? (
				<img src={tab.favicon} alt="" className="size-3.5 shrink-0 rounded-sm" />
			) : (
				<Globe className="size-3.5 shrink-0 opacity-70" aria-hidden="true" />
			)}

			<span className="min-w-0 flex-1 truncate">{tabLabel(tab, labels)}</span>

			<button
				type="button"
				aria-label={labels.closeTab}
				title={labels.closeTab}
				onMouseDown={(event) => {
					event.preventDefault();
					event.stopPropagation();
				}}
				onClick={(event) => {
					event.stopPropagation();
					onClose(tab.id);
				}}
				className={cn(
					"inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-opacity hover:bg-muted-foreground/20 hover:text-foreground",
					active ? "opacity-70" : "opacity-0 group-hover:opacity-70",
				)}
			>
				<X className="size-3" aria-hidden="true" />
			</button>
		</div>
	);
}

interface CloseAllButtonProps {
	count: number;
	onConfirm: () => void;
	labels: BrowserLabels;
}

/**
 * "Close all" button with an inline confirmation.
 *
 * `confirming` stays local on purpose: when the tab count drops to one the parent stops
 * rendering this component, which discards the state. Lifting it would leave a stale
 * `true` when tabs are closed from another entry point, and the confirmation would pop
 * up by itself when the count later rises again.
 */
function CloseAllButton({ count, onConfirm, labels }: CloseAllButtonProps) {
	const [confirming, setConfirming] = useState(false);

	if (!confirming) {
		return (
			<button
				type="button"
				data-testid="browser-close-all"
				aria-label={labels.closeAll}
				title={`${labels.closeAll} (${count})`}
				onClick={() => setConfirming(true)}
				className="mb-0.5 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
			>
				<SquareX className="size-4" aria-hidden="true" />
			</button>
		);
	}

	return (
		<div
			role="alertdialog"
			aria-label={labels.closeAllConfirmTitle}
			title={labels.closeAllConfirmDescription}
			className="mb-0.5 flex shrink-0 items-center gap-1 rounded-full border border-destructive/40 bg-background py-0.5 pr-1 pl-2"
		>
			<span className="text-[10px] text-muted-foreground">{labels.closeAllConfirmTitle}</span>
			<button
				type="button"
				data-testid="browser-close-all-confirm"
				onClick={onConfirm}
				className="cursor-pointer rounded-full bg-destructive px-1.5 py-0.5 text-[10px] text-destructive-foreground hover:bg-destructive/90"
			>
				{labels.closeAllConfirmAction}
			</button>
			<button
				type="button"
				onClick={() => setConfirming(false)}
				className="cursor-pointer rounded-full px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground"
			>
				{labels.cancel}
			</button>
		</div>
	);
}

export function BrowserTabStrip({
	tabs,
	activeTabId,
	onActivate,
	onClose,
	onNewTab,
	onCloseAll,
	labels,
}: BrowserTabStripProps) {
	const scrollRef = useRef<HTMLDivElement>(null);

	// The scrollbar is hidden: a vertical wheel over the strip becomes horizontal scroll.
	// Only intercept when the strip actually overflows, otherwise the panel's scroll is swallowed.
	useEffect(() => {
		const el = scrollRef.current;
		if (!el) return;
		const onWheel = (event: WheelEvent) => {
			// Ctrl/Cmd + wheel is the host's zoom gesture; leave it to Chromium.
			if (event.ctrlKey || event.metaKey) return;
			if (event.deltaX !== 0 || event.deltaY === 0) return;
			if (el.scrollWidth <= el.clientWidth) return;
			event.preventDefault();
			el.scrollLeft += event.deltaY;
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
	}, []);

	// Keep the active tab visible: switching, opening, closing a predecessor and resizing
	// all reflow the strip. Only `scrollLeft` changes, so this never retriggers the observer.
	useEffect(() => {
		const el = scrollRef.current;
		if (!el) return;
		const revealActive = () => {
			if (activeTabId == null) return;
			const item = el.querySelector<HTMLElement>(`[data-testid="browser-tab-${activeTabId}"]`);
			if (!item) return;
			const left = item.offsetLeft;
			const right = left + item.offsetWidth;
			if (left < el.scrollLeft) el.scrollLeft = left;
			else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth;
		};
		revealActive();
		const observer = new ResizeObserver(revealActive);
		observer.observe(el);
		return () => observer.disconnect();
	}, [activeTabId, tabs.length]);

	return (
		<div
			data-testid="browser-tab-strip"
			// items-end + pt-1: tabs sit on the bottom edge, like Chrome's "tab grows out of content" seam.
			// No overflow on the right: only the tab area scrolls; "+" and "close all" stay fixed.
			className="flex h-9 shrink-0 items-end gap-1 bg-muted/60 pr-1 pt-1 pl-2"
		>
			<div
				ref={scrollRef}
				data-testid="browser-tab-scroll"
				// relative: makes each tab's offsetLeft relative to the scroller (used above).
				className="relative flex min-w-0 flex-1 items-end gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
			>
				{tabs.map((tab) => (
					<BrowserTabItem
						key={tab.id}
						tab={tab}
						active={tab.id === activeTabId}
						onActivate={onActivate}
						onClose={onClose}
						labels={labels}
					/>
				))}
			</div>

			<button
				type="button"
				data-testid="browser-new-tab"
				aria-label={labels.newTab}
				title={`${labels.newTab} (Ctrl+T)`}
				onClick={onNewTab}
				className="mb-0.5 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
			>
				<Plus className="size-4" aria-hidden="true" />
			</button>

			{/* With one tab its own X is enough; a second "close all" would only invite misclicks. */}
			{onCloseAll && tabs.length > 1 && (
				<CloseAllButton count={tabs.length} onConfirm={onCloseAll} labels={labels} />
			)}
		</div>
	);
}
