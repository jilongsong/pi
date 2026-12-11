/**
 * Framework-free part of the browser package: URL parsing for the address bar, page-block
 * selection for `read`, and the metadata payload added to agent instructions.
 *
 * These modules have no Electron, React or Node dependency, so they can run in a
 * renderer, in a server process or in a test.
 */

export type {
	BrowserApi,
	BrowserBridgeEndpoint,
	BrowserCommand,
	BrowserFreeze,
	BrowserRect,
	BrowserState,
	BrowserTab,
	BrowserTabError,
} from "../types.ts";
export type { BrowserContextPayload, BrowserContextTab } from "./context-payload.ts";
export {
	buildBrowserContextSection,
	formatChars,
	parseBrowserContextPayload,
	toBrowserContextPayload,
} from "./context-payload.ts";
export { DEFAULT_SEARCH_BASE, resolveOmniboxInput, toLocalFileUrl } from "./omnibox.ts";
export type { PageBlock, RankedBlock, ReadMode, SelectReadOptions, SelectReadResult } from "./page-read.ts";
export {
	DEFAULT_READ_CHARS,
	DEFAULT_READ_COUNT,
	MAX_READ_CHARS,
	MAX_READ_COUNT,
	MIN_READ_CHARS,
	rankBlocks,
	selectReadBlocks,
	tokenize,
} from "./page-read.ts";
