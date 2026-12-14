// Model-facing tools for agent-browser.
//
// The package owns the browser kernel and the loopback client; this file owns
// the part a model needs: names, schemas, result shaping, error translation and
// which tools are declared up front. Keep it framework-light and testable: the
// extension factory only resolves the bridge endpoint, and registerBrowserTools
// takes a client so tests can drive it without Electron.
import {
	defineTool,
	type ExtensionAPI,
	type InlineExtension,
	type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type, type TSchema } from "typebox";
import {
	type BrowserBridgeEndpoint,
	type BrowserState,
	type BrowserTab,
	selectReadBlocks,
	type SelectReadResult,
} from "agent-browser";
import {
	BrowserBridgeError,
	type BrowserClient,
	type ClickResult,
	createBrowserClient,
	type ReadResult,
	resolveBridgeFromEnv,
	type ScreenshotResult,
	type SnapshotResult,
} from "agent-browser/client";

const BROWSER_NAMESPACE = {
	name: "browser",
	description: "The built-in browser panel; every action targets the active tab.",
} as const;

/** Keep one read call bounded even though the bridge can return more. */
const READ_BLOCKS = 600;
const READ_CHARS = 200_000;

type TextResult = {
	content: Array<{ type: "text"; text: string }>;
	details: Record<string, unknown>;
};

type ImageResult = {
	content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }>;
	details: Record<string, unknown>;
};

type ToolFailure = TextResult & { isError: true };

type ToolOutcome<T> = { ok: true; value: T } | { ok: false; failure: ToolFailure };

function textResult(text: string, details: Record<string, unknown> = {}): TextResult {
	return { content: [{ type: "text", text }], details };
}

function imageResult(data: string, details: Record<string, unknown>): ImageResult {
	// The text part is what the tool row shows as its summary; the image part is
	// what the model receives. An image-only result would render as "[图片]".
	return {
		content: [{ type: "text", text: "Screenshot captured." }, { type: "image", data, mimeType: "image/png" }],
		details,
	};
}

function failure(text: string, code: string, retryable: boolean): ToolFailure {
	return {
		content: [{ type: "text", text }],
		details: { code, retryable },
		isError: true,
	};
}

/** Translate the bridge's machine-readable failures into instructions the model can act on. */
function bridgeFailure(error: BrowserBridgeError): ToolFailure | null {
	switch (error.code) {
		case "AUTO_REVEAL_DISABLED":
			return failure(
				"The browser panel is hidden and the user disabled AI auto-reveal. Ask the user to open the browser panel, then retry.",
				error.code,
				false,
			);
		case "browser-not-open":
			return failure(
				"The browser has no open page. Call browser_open with the target URL first.",
				error.code,
				false,
			);
		default:
			return failure(`Browser request failed (${error.code}): ${error.message}`, error.code, error.retryable);
	}
}

function abortError(): Error {
	const error = new Error("browser tool aborted");
	error.name = "AbortError";
	return error;
}

/**
 * Stop waiting when the agent turn is aborted. The HTTP request may still finish
 * in the panel; what matters here is that the model does not hold the turn open.
 */
async function withAbort<T>(operation: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
	if (!signal) return operation;
	if (signal.aborted) throw abortError();
	return new Promise<T>((resolve, reject) => {
		const onAbort = (): void => reject(abortError());
		signal.addEventListener("abort", onAbort, { once: true });
		operation.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
	});
}

async function attempt<T>(
	signal: AbortSignal | undefined,
	operation: () => Promise<T>,
): Promise<ToolOutcome<T>> {
	try {
		return { ok: true, value: await withAbort(operation(), signal) };
	} catch (error) {
		if (error instanceof BrowserBridgeError) {
			const translated = bridgeFailure(error);
			if (translated) return { ok: false, failure: translated };
		}
		throw error;
	}
}

function formatTabs(tabs: readonly BrowserTab[]): string {
	if (tabs.length === 0) return "No tabs are open.";
	return tabs
		.map((tab) => {
			const active = tab.active ? "*" : " ";
			const loading = tab.loading ? " [loading]" : "";
			return `${active} #${tab.id} ${tab.title || "(untitled)"} — ${tab.url}${loading}`;
		})
		.join("\n");
}

function formatState(state: BrowserState): string {
	const status = state.open ? `${state.tabCount} tab(s), active #${state.activeTabId ?? "none"}` : "closed";
	const lines = [`Browser ${status}.`];
	if (state.open) lines.push(formatTabs(state.tabs));
	if (state.error) lines.push(`Last error: ${state.error.message}`);
	return lines.join("\n");
}

function formatSnapshot(result: SnapshotResult): string {
	const lines = [`${result.title || "(untitled)"} — ${result.url}`];
	if (result.text) lines.push("", result.text);
	if (result.elements.length > 0) {
		lines.push("", "Elements:");
		for (const [index, element] of result.elements.entries()) {
			const label = element.text?.trim() || element.tag || "(no text)";
			const selector = element.selector ? `  ${element.selector}` : "";
			lines.push(`${index + 1}. ${label}${selector}`);
		}
	}
	if (result.truncated) {
		lines.push("", `Truncated. Next offset: ${result.nextOffset ?? "none"}.`);
	}
	return lines.join("\n");
}

function formatRead(page: ReadResult, picked: SelectReadResult): string {
	const lines = [
		`${page.title || "(untitled)"} — ${page.url ?? ""}`,
		`mode=${picked.mode} chars=${picked.usedChars}${picked.truncated ? " truncated" : ""}`,
	];
	for (const block of picked.blocks) {
		const heading = block.headingPath?.length ? `${block.headingPath.join(" > ")}\n` : "";
		const anchor = block.anchor ? ` ${block.anchor}` : "";
		lines.push("", `[${block.index}] ${block.tag}${anchor}`, `${heading}${block.text}`);
	}
	if (picked.nextStart !== null) lines.push("", `Next start: ${picked.nextStart}`);
	if (picked.fallback) lines.push("", "No block matched the query; returned the start of the page.");
	return lines.join("\n");
}

function formatClick(result: ClickResult): string {
	const lines = [`click: ${result.ok ? "ok" : `failed (${result.reason ?? "unknown"})`}`];
	if (result.tag || result.text) lines.push(`target: ${[result.tag, result.text].filter(Boolean).join(" ")}`);
	if (result.pageChanged !== undefined) lines.push(`pageChanged: ${result.pageChanged}`);
	if (result.urlAfter) lines.push(`url: ${result.urlAfter}`);
	if (result.candidates?.length) {
		lines.push("candidates:");
		for (const candidate of result.candidates) {
			lines.push(`  ${candidate.n}. ${candidate.text || candidate.tag}  ${candidate.selector}`);
		}
	}
	return lines.join("\n");
}

function formatJson(value: unknown): string {
	return JSON.stringify(value) ?? "null";
}

function formatScreenshot(shot: ScreenshotResult): ImageResult | ToolFailure {
	if (!shot.base64) {
		return failure(`Screenshot failed: ${shot.reason ?? "the panel returned no image"}`, "screenshot-failed", false);
	}
	return imageResult(shot.base64, {
		width: shot.width,
		height: shot.height,
		truncated: shot.truncated,
	});
}

/** Add the shared namespace, exposure defaults and sequential execution to every browser tool. */
function defineBrowserTool<TParams extends TSchema, TDetails = unknown>(
	tool: ToolDefinition<TParams, TDetails>,
): ToolDefinition<TParams, TDetails> {
	return defineTool<TParams, TDetails>({
		...tool,
		namespace: BROWSER_NAMESPACE,
		executionMode: "sequential",
		annotations: { openWorldHint: true, ...tool.annotations },
	});
}

/** Registers every browser tool on a kernel extension. Exported for tests and alternate hosts. */
export function registerBrowserTools(pi: ExtensionAPI, browser: BrowserClient): void {
	pi.registerTool(
		defineBrowserTool({
			name: "browser_open",
			label: "打开浏览器",
			description: "Open the built-in browser at a URL, or reveal it when it is already open.",
			promptSnippet: "Open or reveal the built-in browser",
			parameters: Type.Object({
				url: Type.Optional(Type.String({ description: "http(s) URL; omit to reveal the current page" })),
			}),
			annotations: { openWorldHint: true },
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.open(params.url));
				return outcome.ok
					? textResult(formatState(outcome.value), { tabCount: outcome.value.tabCount })
					: outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_navigate",
			label: "浏览网页",
			description: "Navigate the active tab to a URL without opening a new tab.",
			promptSnippet: "Navigate the active browser tab",
			parameters: Type.Object({
				url: Type.String({ description: "http(s) URL" }),
			}),
			annotations: { openWorldHint: true },
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.navigate(params.url));
				return outcome.ok ? textResult(formatState(outcome.value)) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_history",
			label: "浏览历史",
			description: "Go back, go forward, or reload the active tab.",
			exposure: "deferred",
			parameters: Type.Object({
				// A string enum rather than a union of literals: some providers reject
				// anyOf in tool parameters. This is the shape coding-agent's StringEnum
				// produces for the same reason.
				action: Type.Unsafe<"back" | "forward" | "reload">({
					type: "string",
					enum: ["back", "forward", "reload"],
				}),
			}),
			annotations: { openWorldHint: true },
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => {
					if (params.action === "back") return browser.back();
					if (params.action === "forward") return browser.forward();
					return browser.reload();
				});
				return outcome.ok ? textResult(formatState(outcome.value)) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_list_tabs",
			label: "列出标签页",
			description: "List every open tab. Browser actions always target the active tab, so use this before switching.",
			promptSnippet: "List open browser tabs",
			parameters: Type.Object({}),
			annotations: { readOnlyHint: true },
			async execute(_toolCallId, _params, signal) {
				const outcome = await attempt(signal, () => browser.tabs());
				return outcome.ok
					? textResult(formatTabs(outcome.value), { tabCount: outcome.value.length })
					: outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_open_tab",
			label: "新建标签页",
			description: "Open a new tab, optionally at a URL, and make it active.",
			exposure: "deferred",
			parameters: Type.Object({
				url: Type.Optional(Type.String({ description: "http(s) URL; omit for a blank tab" })),
			}),
			annotations: { openWorldHint: true },
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.openTab(params.url));
				return outcome.ok ? textResult(formatState(outcome.value)) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_close_tab",
			label: "关闭标签页",
			description: "Close one tab by id.",
			exposure: "deferred",
			parameters: Type.Object({
				tabId: Type.Number({ description: "Tab id from browser_list_tabs" }),
			}),
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.closeTab(params.tabId));
				return outcome.ok ? textResult(formatState(outcome.value)) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_switch_tab",
			label: "切换标签页",
			description: "Make another tab active. Every other browser tool then targets it.",
			promptSnippet: "Switch the active browser tab",
			promptGuidelines: [
				"Browser actions always target the active tab; call browser_switch_tab first when the user refers to another tab.",
			],
			parameters: Type.Object({
				tabId: Type.Number({ description: "Tab id from browser_list_tabs" }),
			}),
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.activateTab(params.tabId));
				return outcome.ok ? textResult(formatState(outcome.value)) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_snapshot",
			label: "读取页面元素",
			description:
				"Return the active tab's visible text and interactive elements with stable selectors. Start here before clicking when the selector is unknown.",
			promptSnippet: "Inspect the active browser tab",
			promptGuidelines: [
				"Call browser_snapshot before browser_click when the selector is unknown; it describes the active tab only.",
			],
			parameters: Type.Object({
				limit: Type.Optional(Type.Number({ description: "Max elements, default 120" })),
				offset: Type.Optional(Type.Number({ description: "Pagination offset from a prior snapshot" })),
				viewportOnly: Type.Optional(Type.Boolean({ description: "Only elements in the current viewport" })),
			}),
			annotations: { readOnlyHint: true },
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.snapshot(params));
				return outcome.ok
					? textResult(formatSnapshot(outcome.value), {
							url: outcome.value.url,
							title: outcome.value.title,
							elementCount: outcome.value.elements.length,
						})
					: outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_get_text",
			label: "读取页面文本",
			description: "Return the active tab's visible text as one truncated block.",
			exposure: "deferred",
			parameters: Type.Object({}),
			annotations: { readOnlyHint: true },
			async execute(_toolCallId, _params, signal) {
				const outcome = await attempt(signal, () => browser.text());
				return outcome.ok ? textResult(outcome.value) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_read",
			label: "读取正文",
			description:
				"Read the active page as semantic blocks. With a query, returns the most relevant blocks in document order; without one, reads sequentially.",
			promptSnippet: "Read the active page as semantic blocks",
			promptGuidelines: [
				"Use browser_read with a query on long pages; use start to continue a sequential read.",
			],
			parameters: Type.Object({
				query: Type.Optional(Type.String({ description: "Natural-language or keyword query" })),
				start: Type.Optional(Type.Number({ description: "Sequential read start block index" })),
				count: Type.Optional(Type.Number({ description: "Max blocks, default 5" })),
				maxChars: Type.Optional(Type.Number({ description: "Character budget, default 6000" })),
			}),
			annotations: { readOnlyHint: true },
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () =>
					browser.read({ maxBlocks: READ_BLOCKS, maxChars: READ_CHARS }),
				);
				if (!outcome.ok) return outcome.failure;
				const picked = selectReadBlocks({
					blocks: outcome.value.blocks ?? [],
					query: params.query,
					start: params.start,
					count: params.count,
					maxChars: params.maxChars,
				});
				return textResult(formatRead(outcome.value, picked), {
					url: outcome.value.url,
					title: outcome.value.title,
					mode: picked.mode,
					blocks: picked.blocks.length,
				});
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_click",
			label: "点击",
			description:
				"Click an element in the active tab by CSS selector or visible text. Prefer text; use nth when several elements match.",
			promptSnippet: "Click an element in the active browser tab",
			promptGuidelines: [
				"Prefer visible text over CSS selectors; nth selects among equal matches.",
				"browser_click reports pageChanged so you can tell a successful click from a visible navigation.",
			],
			parameters: Type.Object({
				selector: Type.Optional(Type.String({ description: "CSS selector" })),
				text: Type.Optional(Type.String({ description: "Visible text" })),
				nth: Type.Optional(Type.Number({ description: "0-based match index" })),
				realClick: Type.Optional(
					Type.Boolean({ description: "Dispatch real mouse events instead of a synthetic click" }),
				),
			}),
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.click(params));
				return outcome.ok ? textResult(formatClick(outcome.value), { ok: outcome.value.ok }) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_type",
			label: "输入文本",
			description: "Focus an input by CSS selector, set its value, and optionally submit.",
			promptSnippet: "Type into an input in the active browser tab",
			parameters: Type.Object({
				selector: Type.String({ description: "CSS selector of an input or textarea" }),
				text: Type.String({ description: "Text to type" }),
				submit: Type.Optional(Type.Boolean({ description: "Press Enter after typing" })),
			}),
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.type(params));
				return outcome.ok ? textResult(formatJson(outcome.value)) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_press_key",
			label: "按键",
			description: "Press a key, optionally after focusing a selector. Examples: Enter, Escape, Control+A.",
			exposure: "deferred",
			parameters: Type.Object({
				key: Type.String({ description: "Key spec such as Enter, Escape, Control+A" }),
				selector: Type.Optional(Type.String({ description: "Focus this selector first" })),
			}),
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.pressKey(params));
				return outcome.ok ? textResult(formatJson(outcome.value)) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_select_option",
			label: "选择选项",
			description: "Select an option in a native <select> by value, visible text, or values list.",
			exposure: "deferred",
			parameters: Type.Object({
				selector: Type.String({ description: "CSS selector of the <select>" }),
				value: Type.Optional(Type.String()),
				text: Type.Optional(Type.String()),
				values: Type.Optional(Type.Array(Type.String())),
				nth: Type.Optional(Type.Number()),
			}),
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.selectOption(params));
				return outcome.ok ? textResult(formatJson(outcome.value)) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_hover",
			label: "悬停",
			description: "Move the mouse over an element by selector or visible text.",
			exposure: "deferred",
			parameters: Type.Object({
				selector: Type.Optional(Type.String()),
				text: Type.Optional(Type.String()),
				nth: Type.Optional(Type.Number()),
			}),
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.hover(params));
				return outcome.ok ? textResult(formatJson(outcome.value)) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_scroll",
			label: "滚动",
			description: "Scroll the active tab vertically. Positive dy scrolls down.",
			promptSnippet: "Scroll the active browser page",
			parameters: Type.Object({
				dy: Type.Number({ description: "Pixels to scroll; positive is down" }),
			}),
			annotations: { readOnlyHint: true },
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.scroll(params.dy));
				return outcome.ok ? textResult(formatJson(outcome.value)) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_wait_for",
			label: "等待元素",
			description: "Wait until a selector exists in the active tab, then return true.",
			exposure: "deferred",
			parameters: Type.Object({
				selector: Type.String({ description: "CSS selector to wait for" }),
				timeoutMs: Type.Optional(Type.Number({ description: "Default 8000" })),
			}),
			annotations: { readOnlyHint: true },
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.waitFor(params.selector, params.timeoutMs));
				return outcome.ok ? textResult(formatJson(outcome.value)) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_screenshot",
			label: "截图",
			description: "Capture the active tab as a PNG. The panel must be visible.",
			promptSnippet: "Capture the active browser tab",
			promptGuidelines: [
				"Use browser_screenshot only when the user asks to see the page or its visual layout; screenshots are large.",
			],
			parameters: Type.Object({
				fullPage: Type.Optional(Type.Boolean({ description: "Capture the whole page, not just the viewport" })),
				selector: Type.Optional(Type.String({ description: "Capture only this element" })),
			}),
			annotations: { readOnlyHint: true },
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () =>
					browser.screenshot({ fullPage: params.fullPage, selector: params.selector }),
				);
				return outcome.ok ? formatScreenshot(outcome.value) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_evaluate",
			label: "执行页面脚本",
			description:
				"Run JavaScript in the active page. Use only when the dedicated tools cannot do the job; it is powerful and always requires approval.",
			exposure: "deferred",
			parameters: Type.Object({
				script: Type.String({ description: "JavaScript expression or statements" }),
				timeoutMs: Type.Optional(Type.Number({ description: "Default 15000" })),
			}),
			annotations: { destructiveHint: true },
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.evaluate(params.script, params.timeoutMs));
				return outcome.ok ? textResult(formatJson(outcome.value)) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_console",
			label: "查看控制台",
			description: "Read recent console messages from the active tab.",
			exposure: "deferred",
			parameters: Type.Object({
				limit: Type.Optional(Type.Number()),
				clear: Type.Optional(Type.Boolean()),
			}),
			annotations: { readOnlyHint: true },
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.consoleMessages(params));
				return outcome.ok ? textResult(formatJson(outcome.value)) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_network",
			label: "查看网络请求",
			description: "Read recent HTTP requests from the active tab, optionally filtered by URL text.",
			exposure: "deferred",
			parameters: Type.Object({
				limit: Type.Optional(Type.Number()),
				filter: Type.Optional(Type.String()),
				clear: Type.Optional(Type.Boolean()),
			}),
			annotations: { readOnlyHint: true },
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.networkRequests(params));
				return outcome.ok ? textResult(formatJson(outcome.value)) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_dialogs",
			label: "查看弹窗",
			description: "Read intercepted alert/confirm/prompt dialogs from the active tab.",
			exposure: "deferred",
			parameters: Type.Object({
				limit: Type.Optional(Type.Number()),
				clear: Type.Optional(Type.Boolean()),
			}),
			annotations: { readOnlyHint: true },
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () => browser.dialogs(params));
				return outcome.ok ? textResult(formatJson(outcome.value)) : outcome.failure;
			},
		}),
	);

	pi.registerTool(
		defineBrowserTool({
			name: "browser_set_dialog_policy",
			label: "设置弹窗策略",
			description: "Choose how alert/confirm/prompt dialogs are answered for the active tab.",
			exposure: "deferred",
			parameters: Type.Object({
				accept: Type.Boolean({ description: "Accept dialogs when true, dismiss when false" }),
				promptText: Type.Optional(Type.String({ description: "Text returned to prompt()" })),
			}),
			async execute(_toolCallId, params, signal) {
				const outcome = await attempt(signal, () =>
					browser.setDialogPolicy({ accept: params.accept, promptText: params.promptText }),
				);
				return outcome.ok ? textResult(formatJson(outcome.value)) : outcome.failure;
			},
		}),
	);
}

/** Extension factory for one bridge endpoint. */
export function createBrowserToolsExtension(endpoint: BrowserBridgeEndpoint): InlineExtension {
	return {
		name: "browser",
		factory(pi) {
			registerBrowserTools(pi, createBrowserClient({ endpoint }));
		},
	};
}

/**
 * Register browser tools only when the host injected a bridge endpoint. A plain
 * web build has no endpoint and therefore declares no browser capability.
 */
export function createBrowserToolsFromEnv(): InlineExtension | null {
	const endpoint = resolveBridgeFromEnv();
	return endpoint ? createBrowserToolsExtension(endpoint) : null;
}
