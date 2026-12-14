/**
 * An extension UI context for hosts that have no terminal: every dialog declines,
 * every decoration is dropped, and only what the host implements (usually
 * `notify`) does anything.
 *
 * Extensions run unchanged in such a host, which is why this exists as one shared
 * definition instead of each host writing its own 30 no-ops: a missing member is
 * a compile error here, so a new extension UI hook cannot silently reach a host
 * that forgot it.
 */

import { type Theme, theme } from "../../modes/interactive/theme/theme.ts";
import type { ExtensionUIContext } from "./types.ts";

/**
 * The shared no-op context. `ExtensionRunner` compares against this instance to
 * tell "no UI bound" from "a host bound one".
 */
export const headlessUIContext: ExtensionUIContext = {
	select: async () => undefined,
	confirm: async () => false,
	input: async () => undefined,
	notify: () => {},
	onTerminalInput: () => () => {},
	setStatus: () => {},
	setWorkingMessage: () => {},
	setWorkingVisible: () => {},
	setWorkingIndicator: () => {},
	setHiddenThinkingLabel: () => {},
	setWidget: () => {},
	setFooter: () => {},
	setHeader: () => {},
	setTitle: () => {},
	custom: async () => undefined as never,
	pasteToEditor: () => {},
	setEditorText: () => {},
	getEditorText: () => "",
	editor: async () => undefined,
	addAutocompleteProvider: () => {},
	setEditorComponent: () => {},
	getEditorComponent: () => undefined,
	get theme() {
		return theme;
	},
	getAllThemes: () => [],
	getTheme: () => undefined,
	setTheme: (_theme: string | Theme) => ({ success: false, error: "UI not available" }),
	getToolsExpanded: () => false,
	setToolsExpanded: () => {},
};

/**
 * The no-op context with the members a host does implement. Pass `notify` to
 * surface what extensions report, which is otherwise lost.
 */
export function createHeadlessUIContext(overrides: Partial<ExtensionUIContext> = {}): ExtensionUIContext {
	return { ...headlessUIContext, ...overrides };
}
