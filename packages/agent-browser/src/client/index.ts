/**
 * Typed client for the browser control bridge.
 *
 * The bridge is a loopback HTTP server owned by the Electron main process. An agent
 * process cannot talk to Electron IPC, so it calls this client instead. Every request
 * carries the one-time bearer token the host injected into the environment.
 *
 * The client is framework-free on purpose: hosts wrap these methods into whatever tool
 * format their agent uses (AI SDK, pi-agent-core, a CLI, MCP). It also keeps the two
 * behaviours that make tool calls usable from a model:
 *
 *   - `browser-not-open` is treated as a race, not a failure: the model often calls
 *     `open` and `snapshot` in the same parallel batch, and the panel becomes visible a
 *     moment later. A short bounded retry hides that frame.
 *   - A hidden panel (user collapsed it, tabs still alive) is revealed once, unless the
 *     user disabled AI auto-reveal. Reveal is capped at one attempt so a user who keeps
 *     closing the panel is not fought by the agent.
 */

import type { PageBlock } from "../core/page-read.ts";
import type { BrowserBridgeEndpoint, BrowserRect, BrowserState, BrowserTab } from "../types.ts";

const DEFAULT_TIMEOUT_MS = 30_000;
const SCREENSHOT_TIMEOUT_MS = 60_000;

const NOT_OPEN_CODE = "browser-not-open";
const AUTO_REVEAL_DISABLED_CODE = "AUTO_REVEAL_DISABLED";
const NOT_OPEN_RETRY_DELAY_MS = 300;
const NOT_OPEN_RETRY_TIMES = 2;
const NOT_OPEN_CONFIRM_DELAY_MS = 300;
const NOT_OPEN_EMPTY_PROBE_DELAY_MS = 300;

/** Success carries `data`, failure carries a machine-readable code and retryability. */
interface BridgeEnvelope<T> {
	ok: boolean;
	data?: T;
	error?: { code?: string; message?: string; retryable?: boolean };
}

export class BrowserBridgeError extends Error {
	readonly code: string;
	readonly status: number;
	readonly retryable: boolean;

	constructor(message: string, code: string, status: number, retryable = true) {
		super(message);
		this.name = "BrowserBridgeError";
		this.code = code;
		this.status = status;
		this.retryable = retryable;
	}
}

export interface CallOptions {
	timeoutMs?: number;
	/**
	 * Target tab. Used only to turn `browser-not-open` into an actionable message when
	 * the user closed that tab; the bridge itself always acts on the active tab.
	 */
	tabId?: number;
	/** Disable the `browser-not-open` retry (used by `/open`, which creates the panel). */
	retry?: boolean;
}

export interface BrowserClientOptions {
	endpoint: BrowserBridgeEndpoint;
	/** Injected for tests or non-standard runtimes; defaults to global fetch. */
	fetch?: typeof fetch;
	defaultTimeoutMs?: number;
	screenshotTimeoutMs?: number;
}

export interface SnapshotOptions {
	limit?: number;
	offset?: number;
	viewportOnly?: boolean;
}

export interface SnapshotElement {
	selector: string;
	tag?: string;
	text?: string;
	nth?: number;
	[key: string]: unknown;
}

export interface SnapshotResult {
	url: string;
	title: string;
	text: string;
	elements: SnapshotElement[];
	truncated: boolean;
	total?: number;
	offset?: number;
	limit?: number;
	nextOffset?: number | null;
	viewportOnly?: boolean;
	scroll: { y: number; height: number };
}

export interface ReadOptions {
	maxBlocks?: number;
	maxChars?: number;
}

export interface ReadOutlineEntry {
	level: number;
	text: string;
	index: number;
}

export interface ReadResult {
	url?: string;
	title?: string;
	blocks?: PageBlock[];
	outline?: ReadOutlineEntry[];
	totalChars?: number;
	totalBlocks?: number;
	truncated?: boolean;
	stats?: { hidden?: number; skipped?: number; duplicates?: number; fallback?: boolean };
}

export interface ClickOptions {
	selector?: string;
	text?: string;
	nth?: number;
	realClick?: boolean;
}

export interface ClickCandidate {
	n: number;
	tag: string;
	text: string;
	selector: string;
}

export interface ClickResult {
	ok: boolean;
	tag?: string;
	text?: string;
	reason?: string;
	count?: number;
	matched?: number;
	candidates?: ClickCandidate[];
	pageChanged?: boolean;
	openedTab?: boolean;
	navigated?: boolean;
	verified?: boolean;
	urlBefore?: string;
	urlAfter?: string;
	titleAfter?: string;
	tabId?: number | null;
	via?: "synthetic" | "mouse";
}

export interface HoverOptions {
	selector?: string;
	text?: string;
	nth?: number;
}

export interface TypeOptions {
	selector: string;
	text: string;
	submit?: boolean;
}

export interface PressKeyOptions {
	key: string;
	selector?: string;
}

export interface SelectOptions {
	selector: string;
	value?: string;
	text?: string;
	values?: string[];
	nth?: number;
}

export interface ScreenshotOptions {
	fullPage?: boolean;
	selector?: string;
}

export interface ScreenshotResult {
	ok?: boolean;
	reason?: string;
	format?: string;
	width?: number;
	height?: number;
	base64?: string;
	tabId?: number;
	mode?: string;
	truncated?: boolean;
	fallback?: boolean;
	fullHeight?: number;
	selector?: string;
}

export interface DiagnosticsOptions {
	limit?: number;
	clear?: boolean;
}

export interface NetworkOptions extends DiagnosticsOptions {
	filter?: string;
}

export interface DialogPolicy {
	accept: boolean;
	promptText?: string;
}

export interface BrowserClient {
	readonly endpoint: BrowserBridgeEndpoint;
	/** Escape hatch for endpoints added to the bridge after this client. */
	call<T>(path: string, body?: unknown, options?: CallOptions): Promise<T>;

	state(): Promise<BrowserState>;
	open(url?: string): Promise<BrowserState>;
	navigate(url: string): Promise<BrowserState>;
	back(): Promise<BrowserState>;
	forward(): Promise<BrowserState>;
	reload(): Promise<BrowserState>;
	close(): Promise<BrowserState>;
	text(): Promise<string>;
	bounds(rect: BrowserRect, container?: { width: number; height: number }): Promise<BrowserState>;

	tabs(): Promise<BrowserTab[]>;
	openTab(url?: string): Promise<BrowserState>;
	closeTab(tabId: number): Promise<BrowserState>;
	activateTab(tabId: number): Promise<BrowserState>;

	snapshot(options?: SnapshotOptions): Promise<SnapshotResult>;
	read(options?: ReadOptions): Promise<ReadResult>;
	click(options: ClickOptions): Promise<ClickResult>;
	hover(options: HoverOptions): Promise<Record<string, unknown>>;
	type(options: TypeOptions): Promise<{ ok: boolean; value?: string; reason?: string }>;
	pressKey(options: PressKeyOptions): Promise<Record<string, unknown>>;
	selectOption(options: SelectOptions): Promise<Record<string, unknown>>;
	scroll(dy: number): Promise<{ y: number; height: number }>;
	waitFor(selector: string, timeoutMs?: number): Promise<boolean>;
	evaluate<T = unknown>(script: string, timeoutMs?: number): Promise<T>;
	screenshot(options?: ScreenshotOptions): Promise<ScreenshotResult>;

	consoleMessages(options?: DiagnosticsOptions): Promise<Record<string, unknown>>;
	networkRequests(options?: NetworkOptions): Promise<Record<string, unknown>>;
	dialogs(options?: DiagnosticsOptions): Promise<Record<string, unknown>>;
	setDialogPolicy(policy: DialogPolicy): Promise<Record<string, unknown>>;
}

/**
 * Reads the bridge endpoint a host injected into this process.
 *
 * Returns null when either value is missing: that is the signal for the host to skip
 * registering browser tools entirely, so a model never plans against a dead capability.
 */
export function resolveBridgeFromEnv(
	env: Record<string, string | undefined> = process.env,
	prefix = "AGENT_BROWSER",
): BrowserBridgeEndpoint | null {
	const enabled = String(env[`${prefix}_ENABLED`] ?? "1")
		.trim()
		.toLowerCase();
	if (enabled === "false" || enabled === "0" || enabled === "off" || enabled === "no") return null;

	const url = env[`${prefix}_BRIDGE`]?.trim();
	const token = env[`${prefix}_TOKEN`]?.trim();
	if (!url || !token) return null;

	return { url: url.replace(/\/+$/, ""), token };
}

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createBrowserClient(options: BrowserClientOptions): BrowserClient {
	const endpoint = options.endpoint;
	const doFetch = options.fetch ?? globalThis.fetch;
	const defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
	const screenshotTimeoutMs = options.screenshotTimeoutMs ?? SCREENSHOT_TIMEOUT_MS;

	async function requestOnce<T>(path: string, body?: unknown, timeoutMs = defaultTimeoutMs): Promise<T> {
		const response = await doFetch(`${endpoint.url}${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers: {
				Authorization: `Bearer ${endpoint.token}`,
				...(body === undefined ? {} : { "Content-Type": "application/json" }),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(timeoutMs),
		});

		const payload = (await response.json().catch(() => null)) as BridgeEnvelope<T> | null;
		if (!payload || payload.ok !== true) {
			throw new BrowserBridgeError(
				payload?.error?.message || `browser bridge responded ${response.status}`,
				payload?.error?.code || "bridge-error",
				response.status,
				payload?.error?.retryable ?? true,
			);
		}
		if (payload.data === undefined) {
			throw new BrowserBridgeError(
				`browser bridge returned no data for ${path}`,
				"empty-response",
				response.status,
				false,
			);
		}
		return payload.data;
	}

	async function readState(): Promise<BrowserState | null> {
		try {
			return await requestOnce<BrowserState>("/state");
		} catch {
			return null;
		}
	}

	async function revealPanel(): Promise<"ok" | "disabled" | "failed"> {
		try {
			await requestOnce("/open", { revealOnly: true });
			return "ok";
		} catch (error) {
			if (error instanceof BrowserBridgeError && error.code === AUTO_REVEAL_DISABLED_CODE) return "disabled";
			return "failed";
		}
	}

	/**
	 * A tab id that is gone must not be reported as "panel not visible": retrying cannot
	 * bring the tab back, and the user did nothing wrong.
	 */
	function describeMissingTab(state: BrowserState | null, tabId: number | undefined): string | null {
		if (tabId == null || !state) return null;
		if (!state.open) {
			return `Tab #${tabId} no longer exists: the browser has no open page. Call browser_open with the target URL first.`;
		}
		const tabs = Array.isArray(state.tabs) ? state.tabs : [];
		if (tabs.length === 0) return null;
		if (tabs.some((tab) => tab.id === tabId)) return null;
		const active = tabs.find((tab) => tab.active);
		const activeLabel = active ? `#${active.id} (${active.title || active.url || "untitled"})` : "none";
		return `Tab #${tabId} no longer exists (active tab: ${activeLabel}). Call browser_list_tabs, or browser_open to reopen.`;
	}

	function explainNotOpen(state: BrowserState | null): Error {
		if (state?.open && state.visible) {
			return new Error(
				"The browser panel just became visible and the page may still be loading. Run this tool once more.",
			);
		}
		if (state?.open) {
			return new Error(
				"The browser panel is not visible (the user may have collapsed it, or it is still opening). Ask the user to show it, then retry.",
			);
		}
		if (!state) {
			return new Error("Could not read the browser panel state. Retry once.");
		}
		return new Error("The browser is not open. Call browser_open with the target URL first, then retry this tool.");
	}

	async function call<T>(path: string, body?: unknown, callOptions: CallOptions = {}): Promise<T> {
		let extraRetryUsed = false;
		let autoExpanded = false;

		for (let attempt = 0; ; attempt += 1) {
			try {
				return await requestOnce<T>(path, body, callOptions.timeoutMs ?? defaultTimeoutMs);
			} catch (error) {
				const retryable = error instanceof BrowserBridgeError && error.code === NOT_OPEN_CODE;
				if (!retryable || callOptions.retry === false || path === "/open") throw error;

				// Probe before waiting: a collapsed panel can be revealed at once, and a closed
				// browser fails fast instead of making the user wait through the full budget.
				if (attempt === 0) {
					const state = await readState();
					const missing = describeMissingTab(state, callOptions.tabId);
					if (missing) throw new Error(missing);

					if (state?.open && !state.visible && !autoExpanded) {
						autoExpanded = true;
						const revealed = await revealPanel();
						if (revealed === "disabled") {
							throw new Error(
								"The browser panel is hidden and the user disabled AI auto-reveal. Do not retry; ask the user to open it.",
							);
						}
						await delay(NOT_OPEN_CONFIRM_DELAY_MS);
						continue;
					}

					// No tab at all: give a parallel browser_open in the same batch a moment,
					// then fail with a fixable instruction instead of polling blindly.
					if (state && !state.open) {
						await delay(NOT_OPEN_EMPTY_PROBE_DELAY_MS);
						const retryState = (await readState()) ?? state;
						if (!retryState.open) throw explainNotOpen(retryState);
						continue;
					}
				}

				if (attempt < NOT_OPEN_RETRY_TIMES) {
					await delay(NOT_OPEN_RETRY_DELAY_MS * (attempt + 1));
					continue;
				}

				// Budget spent: if the panel is visible now, the next request cannot hit 409,
				// so retry once instead of pushing the rerun cost onto the model.
				let state = await readState();
				if (state?.open && !state.visible) {
					await delay(NOT_OPEN_CONFIRM_DELAY_MS);
					state = (await readState()) ?? state;
				}
				const missing = describeMissingTab(state, callOptions.tabId);
				if (missing) throw new Error(missing);

				if (!extraRetryUsed && state?.open && state.visible) {
					extraRetryUsed = true;
					continue;
				}

				if (!autoExpanded && state?.open && !state.visible) {
					autoExpanded = true;
					const revealed = await revealPanel();
					if (revealed === "disabled") {
						throw new Error(
							"The browser panel is hidden and the user disabled AI auto-reveal. Do not retry; ask the user to open it.",
						);
					}
					await delay(NOT_OPEN_CONFIRM_DELAY_MS);
					continue;
				}

				throw explainNotOpen(state);
			}
		}
	}

	return {
		endpoint,
		call,

		state: () => requestOnce<BrowserState>("/state"),
		open: (url) => requestOnce<BrowserState>("/open", { url }),
		navigate: (url) => call<BrowserState>("/navigate", { url }),
		back: () => call<BrowserState>("/back"),
		forward: () => call<BrowserState>("/forward"),
		reload: () => call<BrowserState>("/reload"),
		close: () => call<BrowserState>("/close"),
		text: () => call<string>("/text"),
		bounds: (rect, container) => call<BrowserState>("/bounds", { ...rect, container }),

		tabs: () => call<BrowserTab[]>("/tabs"),
		openTab: (url) => call<BrowserState>("/tabs/open", { url }),
		closeTab: (tabId) => call<BrowserState>("/tabs/close", { tabId }, { tabId }),
		activateTab: (tabId) => call<BrowserState>("/tabs/activate", { tabId }, { tabId }),

		snapshot: (snapshotOptions) =>
			call<SnapshotResult>("/snapshot", {
				limit: snapshotOptions?.limit,
				offset: snapshotOptions?.offset,
				viewportOnly: snapshotOptions?.viewportOnly,
			}),
		read: (readOptions) =>
			call<ReadResult>("/read", { maxBlocks: readOptions?.maxBlocks, maxChars: readOptions?.maxChars }),
		click: (clickOptions) =>
			call<ClickResult>("/click", {
				selector: clickOptions.selector,
				text: clickOptions.text,
				nth: clickOptions.nth,
				realClick: clickOptions.realClick,
			}),
		hover: (hoverOptions) =>
			call<Record<string, unknown>>("/hover", {
				selector: hoverOptions.selector,
				text: hoverOptions.text,
				nth: hoverOptions.nth,
			}),
		type: (typeOptions) =>
			call<{ ok: boolean; value?: string; reason?: string }>("/type", {
				selector: typeOptions.selector,
				text: typeOptions.text,
				submit: Boolean(typeOptions.submit),
			}),
		pressKey: (pressOptions) =>
			call<Record<string, unknown>>("/press", { key: pressOptions.key, selector: pressOptions.selector }),
		selectOption: (selectOptions) =>
			call<Record<string, unknown>>("/select", {
				selector: selectOptions.selector,
				value: selectOptions.value,
				text: selectOptions.text,
				values: selectOptions.values,
				nth: selectOptions.nth,
			}),
		scroll: (dy) => call<{ y: number; height: number }>("/scroll", { dy }),
		waitFor: (selector, timeoutMs) =>
			call<boolean>("/wait", { selector, timeoutMs }, { timeoutMs: defaultTimeoutMs }),
		evaluate: <T = unknown>(script: string, timeoutMs?: number) => {
			const budget = Math.max(1_000, Number(timeoutMs) || 15_000);
			return call<T>("/evaluate", { script, timeoutMs: budget }, { timeoutMs: budget + 5_000 });
		},
		screenshot: (shotOptions) =>
			call<ScreenshotResult>(
				"/screenshot",
				{ fullPage: shotOptions?.fullPage, selector: shotOptions?.selector },
				{ timeoutMs: screenshotTimeoutMs },
			),

		consoleMessages: (diagnosticsOptions) =>
			call<Record<string, unknown>>("/console", {
				limit: diagnosticsOptions?.limit,
				clear: diagnosticsOptions?.clear,
			}),
		networkRequests: (networkOptions) =>
			call<Record<string, unknown>>("/network", {
				limit: networkOptions?.limit,
				filter: networkOptions?.filter,
				clear: networkOptions?.clear,
			}),
		dialogs: (diagnosticsOptions) =>
			call<Record<string, unknown>>("/dialogs", {
				limit: diagnosticsOptions?.limit,
				clear: diagnosticsOptions?.clear,
			}),
		setDialogPolicy: (policy) =>
			call<Record<string, unknown>>("/dialog-policy", { accept: policy.accept, promptText: policy.promptText }),
	};
}
