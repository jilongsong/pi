"use client";

/**
 * Chrome-style toolbar: navigation buttons plus the address bar.
 *
 * The address bar is controlled but keeps its own editing state: the main process
 * broadcasts state on every navigation, so binding the input directly to `state.url`
 * would overwrite what the user is still typing. Local `address` follows the active
 * tab's URL only while the input is not being edited.
 */

import {
	ArrowLeft,
	ArrowRight,
	Home,
	Loader2,
	Maximize2,
	Minimize2,
	RotateCw,
	ShieldCheck,
	SquareArrowOutUpRight,
	X,
} from "lucide-react";
import { type KeyboardEvent, type RefObject } from "react";

import type { BrowserTab } from "../src/types.ts";
import { cn } from "./cn.ts";
import type { BrowserLabels } from "./defaults.ts";

export interface BrowserToolbarProps {
	activeTab: BrowserTab | null;
	address: string;
	onAddressChange: (value: string) => void;
	onSubmit: (value: string) => void;
	onBack: () => void;
	onForward: () => void;
	onReload: () => void;
	onHome: () => void;
	onOpenExternal: () => void;
	/** Sidebar <-> fill (a narrow sidebar can temporarily expand). */
	maximized: boolean;
	onToggleMaximize: () => void;
	onCloseBrowser: () => void;
	/** Editing state: the main process broadcast must not overwrite a half-typed URL. */
	onEditingChange: (editing: boolean) => void;
	inputRef: RefObject<HTMLInputElement | null>;
	labels: BrowserLabels;
}

function NavButton({
	label,
	disabled,
	onClick,
	children,
}: {
	label: string;
	disabled?: boolean;
	onClick: () => void;
	children: React.ReactNode;
}) {
	return (
		<button
			type="button"
			title={label}
			aria-label={label}
			disabled={disabled}
			onClick={onClick}
			className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
		>
			{children}
		</button>
	);
}

export function BrowserToolbar({
	activeTab,
	address,
	onAddressChange,
	onSubmit,
	onBack,
	onForward,
	onReload,
	onHome,
	onOpenExternal,
	maximized,
	onToggleMaximize,
	onCloseBrowser,
	onEditingChange,
	inputRef,
	labels,
}: BrowserToolbarProps) {
	const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key === "Enter") {
			event.preventDefault();
			onSubmit(address);
			return;
		}
		if (event.key === "Escape") {
			event.preventDefault();
			onAddressChange(activeTab?.url ?? "");
			inputRef.current?.blur();
		}
	};

	return (
		<div data-testid="browser-toolbar" className="flex h-12 shrink-0 items-center gap-0.5 border-b px-2">
			<NavButton label={labels.back} disabled={!activeTab?.canGoBack} onClick={onBack}>
				<ArrowLeft className="size-4" aria-hidden="true" />
			</NavButton>
			<NavButton label={labels.forward} disabled={!activeTab?.canGoForward} onClick={onForward}>
				<ArrowRight className="size-4" aria-hidden="true" />
			</NavButton>
			<NavButton label={labels.reload} onClick={onReload}>
				{activeTab?.loading ? (
					<Loader2 className="size-4 animate-spin" aria-hidden="true" />
				) : (
					<RotateCw className="size-4" aria-hidden="true" />
				)}
			</NavButton>
			<NavButton label={labels.home} onClick={onHome}>
				<Home className="size-4" aria-hidden="true" />
			</NavButton>

			{/* Omnibox: Chrome's address bar is pill-shaped and lifts to the foreground on focus. */}
			<form
				className="mx-1.5 min-w-0 flex-1"
				onSubmit={(event) => {
					event.preventDefault();
					onSubmit(address);
				}}
			>
				<div
					className={cn(
						"flex h-8 items-center gap-2 rounded-full border border-transparent bg-muted/70 px-3 transition-colors",
						"focus-within:border-border focus-within:bg-background",
					)}
				>
					<ShieldCheck className="size-3.5 shrink-0 text-muted-foreground/70" aria-hidden="true" />
					<input
						ref={inputRef}
						data-testid="browser-address"
						value={address}
						onChange={(event) => onAddressChange(event.target.value)}
						onKeyDown={handleKeyDown}
						onFocus={(event) => {
							onEditingChange(true);
							event.currentTarget.select();
						}}
						onBlur={() => onEditingChange(false)}
						placeholder={labels.addressPlaceholder}
						spellCheck={false}
						autoComplete="off"
						className="h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground/70"
					/>
				</div>
			</form>

			<NavButton label={maximized ? labels.restore : labels.maximize} onClick={onToggleMaximize}>
				{maximized ? (
					<Minimize2 className="size-4" aria-hidden="true" />
				) : (
					<Maximize2 className="size-4" aria-hidden="true" />
				)}
			</NavButton>
			<NavButton label={labels.openExternal} disabled={!activeTab?.url} onClick={onOpenExternal}>
				<SquareArrowOutUpRight className="size-4" aria-hidden="true" />
			</NavButton>
			<NavButton label={labels.closeBrowser} onClick={onCloseBrowser}>
				<X className="size-4" aria-hidden="true" />
			</NavButton>
		</div>
	);
}
