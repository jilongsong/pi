"use client";

/**
 * New-tab page (what Chrome shows before a page loads).
 *
 * Needed because the native view collapses at `about:blank`: without this component the
 * user would click "+" and see a blank rectangle instead of a browser.
 *
 * Layout decisions:
 *   1. The search field is the only primary element: a quiet pill that lifts on focus;
 *   2. The brand appears once, and only when the host provides one;
 *   3. Shortcuts sit on bare icons; a light circle appears on hover;
 *   4. A 1px footer closes the page: AI capability on the left, shortcuts on the right.
 *
 * The panel can be 360-960px wide. Shortcuts use fixed column counts (3 / 6) with fluid
 * cell width instead of a fixed px width plus flex-wrap: at ~520px a 5x86px row leaves a
 * ragged "5+1" line, while fixed columns collapse cleanly to 3.
 */

import { Globe, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { BrowserLabels, NewTabBranding, NewTabShortcut } from "./defaults.ts";

/**
 * Shortcut icon: derived from the site's own /favicon.ico.
 * No third-party favicon service: those need network access or leak visited domains.
 */
function faviconFor(target: string): string | null {
	try {
		return `${new URL(target).origin}/favicon.ico`;
	} catch {
		return null;
	}
}

/** Falls back to a letter tile when a site has no icon, is offline, or blocks hotlinking. */
function ShortcutIcon({ url, label }: { url: string; label: string }) {
	const src = faviconFor(url);
	const [failed, setFailed] = useState(false);
	const imgRef = useRef<HTMLImageElement | null>(null);

	/**
	 * SSR can emit the <img> before React mounts, so an error may fire before onError is
	 * attached. Check the already-failed state once after mount.
	 */
	useEffect(() => {
		const img = imgRef.current;
		if (img && img.complete && img.naturalWidth === 0) setFailed(true);
	}, [src]);

	if (!src || failed) {
		return (
			<span
				aria-hidden="true"
				className="grid size-6 place-items-center rounded-[6px] bg-black/[0.07] text-[12px] font-semibold text-muted-foreground dark:bg-white/10"
			>
				{label.slice(0, 1).toUpperCase()}
			</span>
		);
	}

	return (
		<img
			ref={imgRef}
			src={src}
			alt=""
			width={24}
			height={24}
			loading="lazy"
			draggable={false}
			// Some sites block hotlinked images by Referer; no-referrer is more reliable.
			referrerPolicy="no-referrer"
			className="size-6 rounded-[4px] object-contain"
			onError={() => setFailed(true)}
		/>
	);
}

export interface NewTabPageProps {
	onNavigate: (url: string) => void;
	labels: BrowserLabels;
	shortcuts?: NewTabShortcut[];
	branding?: NewTabBranding;
}

export function NewTabPage({ onNavigate, labels, shortcuts = [], branding }: NewTabPageProps) {
	const [keyword, setKeyword] = useState("");

	return (
		<div
			data-testid="browser-new-tab-page"
			className="@container flex h-full w-full flex-col overflow-y-auto bg-gradient-to-b from-muted/35 via-background to-background"
		>
			<div className="flex min-h-0 flex-1 flex-col items-center justify-center px-7 pt-5 pb-6">
				<div className="flex shrink-0 items-center gap-3 @min-[420px]:gap-[15px]">
					<div className="shrink-0">
						{branding?.logoSrc ? (
							// Native <img> on purpose: standalone builds have no image optimizer,
							// so /_next/image would 404 while a static file works.
							<img
								src={branding.logoSrc}
								alt=""
								width={74}
								height={74}
								draggable={false}
								className="size-[56px] object-contain drop-shadow-[0_8px_16px_rgba(140,120,140,0.2)] @min-[420px]:size-[74px]"
							/>
						) : (
							<span className="grid size-[56px] place-items-center rounded-2xl bg-black/[0.05] text-muted-foreground dark:bg-white/10 @min-[420px]:size-[74px]">
								<Globe className="size-7 @min-[420px]:size-9" aria-hidden="true" />
							</span>
						)}
					</div>
					{branding?.name ? (
						<div
							className="flex flex-col text-[22px] leading-[1.03] font-semibold text-foreground @min-[420px]:text-[27px]"
							aria-label={branding.ariaLabel ?? branding.name}
						>
							{branding.name}
						</div>
					) : null}
				</div>

				{/* Search / address: the single primary input on the page (Google-style pill). */}
				<form
					className="mt-8 w-full max-w-[480px]"
					onSubmit={(event) => {
						event.preventDefault();
						const value = keyword.trim();
						if (value) onNavigate(value);
					}}
				>
					<div className="flex h-[54px] items-center gap-3.5 rounded-[27px] border border-border bg-background px-[21px] shadow-[0_1px_2px_rgba(32,33,36,0.04)] transition-[box-shadow,border-color] duration-200 hover:border-transparent hover:shadow-[0_1px_7px_rgba(32,33,36,0.14)] focus-within:border-transparent focus-within:shadow-[0_2px_13px_rgba(32,33,36,0.19)] dark:shadow-none dark:hover:shadow-[0_1px_8px_rgba(0,0,0,0.55)] dark:focus-within:shadow-[0_2px_12px_rgba(0,0,0,0.65)]">
						<Search className="size-5 shrink-0 text-muted-foreground" strokeWidth={2} aria-hidden="true" />
						<input
							data-testid="browser-new-tab-search"
							// biome-ignore lint/a11y/noAutofocus: the new-tab page exists to receive input.
							autoFocus
							value={keyword}
							onChange={(event) => setKeyword(event.target.value)}
							placeholder={labels.newTabSearchPlaceholder}
							aria-label={labels.newTabSearchLabel}
							spellCheck={false}
							autoComplete="off"
							className="h-full min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground/70"
						/>
						<kbd className="hidden shrink-0 text-[10px] font-medium tracking-[0.08em] text-muted-foreground/60 uppercase @min-[380px]:block">
							{labels.newTabEnterHint}
						</kbd>
					</div>
				</form>

				{shortcuts.length > 0 ? (
					<div className="mt-8 grid w-full max-w-[536px] grid-cols-3 gap-x-1 gap-y-0.5 @min-[440px]:grid-cols-6">
						{shortcuts.map((item) => (
							<button
								key={item.url}
								type="button"
								onClick={() => onNavigate(item.url)}
								title={item.hint ? `${item.label} · ${item.hint}` : item.label}
								className="group flex min-w-0 cursor-pointer flex-col items-center gap-2 rounded-xl px-0.5 py-1.5 transition-colors focus-visible:outline-none"
							>
								<span className="grid size-[46px] place-items-center rounded-full transition-colors group-hover:bg-black/[0.055] group-focus-visible:bg-black/[0.055] dark:group-hover:bg-white/10 dark:group-focus-visible:bg-white/10">
									<ShortcutIcon url={item.url} label={item.label} />
								</span>
								<span className="w-full truncate text-center text-[11.5px] text-muted-foreground transition-colors group-hover:text-foreground">
									{item.label}
								</span>
							</button>
						))}
					</div>
				) : null}
			</div>

			{/* Footer: 1px seam; capability on the left, shortcuts on the right (hidden on narrow panels). */}
			<div className="flex h-8 shrink-0 items-center gap-2 border-t border-border/60 px-[18px] text-[10px] text-muted-foreground/80">
				<span className="inline-flex min-w-0 items-center gap-1.5">
					<span aria-hidden="true" className="size-[5px] shrink-0 rounded-full bg-emerald-500" />
					<span className="truncate">{labels.newTabFooter}</span>
				</span>
				<span className="ml-auto hidden shrink-0 items-center gap-3.5 @min-[460px]:flex">
					<span>
						<b className="font-medium text-foreground/60">Ctrl</b>+<b className="font-medium text-foreground/60">T</b>{" "}
						{labels.newTabFooterShortcut}
					</span>
					<span>
						<b className="font-medium text-foreground/60">Ctrl</b>+<b className="font-medium text-foreground/60">L</b>{" "}
						{labels.newTabFooterAddress}
					</span>
				</span>
			</div>
		</div>
	);
}
