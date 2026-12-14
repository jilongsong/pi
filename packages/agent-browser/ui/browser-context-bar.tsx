"use client";

/**
 * Browser awareness bar, mounted directly above the composer (not inside the message thread).
 *
 * It belongs next to the input because it describes what this turn will carry as context;
 * the message thread should only contain the conversation itself.
 *
 * Two states:
 *   1. no shell / panel collapsed / no tabs -> render nothing (no empty row in every session);
 *   2. tabs open -> collapsed line with the active tab's title and size; expanding shows
 *      URL and structure.
 *
 * Only metadata is shown: text length and h1/h2 headings sampled by the main process after
 * load. The body is never shown here.
 */

import { ChevronDown } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { formatChars } from "../src/core/context-payload.ts";
import type { BrowserApi, BrowserState } from "../src/types.ts";
import { cn } from "./cn.ts";
import { type BrowserLabels, DEFAULT_LABELS } from "./defaults.ts";
import { type BrowserUiStore, browserUiStore, getBrowserApi, useBrowserUi } from "./store.ts";

export interface BrowserContextBarProps {
	api?: BrowserApi | null;
	labels?: Partial<BrowserLabels>;
	store?: BrowserUiStore;
}

export function BrowserContextBar({ api: apiProp, labels: labelOverrides, store = browserUiStore }: BrowserContextBarProps) {
	const labels: BrowserLabels = { ...DEFAULT_LABELS, ...labelOverrides };
	const api = apiProp !== undefined ? apiProp : getBrowserApi();

	// Panel visibility lives in the UI store. Closing the browser only hides the native view,
	// so "has tabs" does not mean "the user is looking at it".
	const ui = useBrowserUi(store);
	const [state, setState] = useState<BrowserState | null>(null);
	const [expanded, setExpanded] = useState(false);

	useEffect(() => {
		if (!api) return;

		let alive = true;
		void api
			.getState()
			.then((next) => {
				if (alive) setState(next);
			})
			.catch(() => {
				/* shell not ready: stay silent */
			});

		const off = api.onStateChange((next) => {
			if (alive) setState(next);
		});

		return () => {
			alive = false;
			off();
		};
	}, [api]);

	const activeTab = useMemo(() => {
		if (!state) return null;
		return state.tabs.find((tab) => tab.id === state.activeTabId) ?? null;
	}, [state]);

	// Collapsed panel or no tabs: render nothing. Checking only `tabs.length` is not enough:
	// closing the panel keeps the tabs alive in the main process.
	if (!ui.open || !state || state.tabs.length === 0) return null;

	const headings = activeTab?.headings ?? [];
	return (
		<div className="mb-2 overflow-hidden rounded-xl border border-border bg-card">
			<ContextHeader
				title={activeTab?.title?.trim() || state.title?.trim() || labels.contextBarUntitled}
				chars={activeTab?.chars ?? null}
				headingCount={headings.length}
				expanded={expanded}
				onToggle={() => setExpanded((value) => !value)}
				labels={labels}
			/>
			{expanded ? <ContextDetail url={state.url} headings={headings} labels={labels} /> : null}
		</div>
	);
}

/** Collapsed line: tab title + size + section count. */
function ContextHeader({
	title,
	chars,
	headingCount,
	expanded,
	onToggle,
	labels,
}: {
	title: string;
	chars: number | null;
	headingCount: number;
	expanded: boolean;
	onToggle: () => void;
	labels: BrowserLabels;
}) {
	return (
		<button
			type="button"
			onClick={onToggle}
			aria-expanded={expanded}
			className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-muted/40"
		>
			<span className="size-1.5 shrink-0 rounded-full bg-emerald-500" />
			<span className="shrink-0 font-medium text-foreground">{labels.contextBarTitle}</span>
			<span className="min-w-0 flex-1 truncate text-foreground/85">{title}</span>
			<span className="shrink-0 tabular-nums text-muted-foreground">
				{chars != null ? `${formatChars(chars)} ${labels.contextBarChars}` : labels.contextBarUnknownSize}
				{headingCount > 0 ? ` · ${headingCount} ${labels.contextBarSections}` : ""}
			</span>
			<ChevronDown
				className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-180")}
			/>
		</button>
	);
}

/** Expanded detail: URL / structure / authorization note. */
function ContextDetail({
	url,
	headings,
	labels,
}: {
	url: string;
	headings: string[];
	labels: BrowserLabels;
}) {
	return (
		<div className="border-t border-dashed border-border bg-muted/20 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
			<div className="flex gap-2">
				<span className="w-9 shrink-0 text-muted-foreground/70">{labels.contextBarAddress}</span>
				<span className="min-w-0 flex-1 truncate text-foreground/80">{url || "—"}</span>
			</div>
			<div className="mt-1 flex gap-2">
				<span className="w-9 shrink-0 text-muted-foreground/70">{labels.contextBarStructure}</span>
				<span className="min-w-0 flex-1 truncate text-foreground/80">
					{headings.length > 0 ? headings.join(" · ") : labels.contextBarNoSections}
				</span>
			</div>
			<p className="mt-2 text-[10.5px] leading-relaxed text-muted-foreground/80">{labels.contextBarNote}</p>
		</div>
	);
}
