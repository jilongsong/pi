// The tools a new Milo session declares up front.
//
// Everything else stays registered but inactive: the model discovers it through
// tool_search. This is deliberately a code constant, not a settings page: the
// interesting decision is which tools are always worth their prompt cost.
import type { AgentSession } from "@earendil-works/pi-coding-agent";

export const MILO_BUILTIN_TOOLS = [
	// Kernel basics.
	"read",
	"write",
	"edit",
	"bash",
	"grep",
	"find",
	"ls",

	// Browser basics. Screenshots are common enough to keep declared, even
	// though their image content is large.
	"browser_open",
	"browser_navigate",
	"browser_list_tabs",
	"browser_switch_tab",
	"browser_snapshot",
	"browser_read",
	"browser_click",
	"browser_type",
	"browser_scroll",
	"browser_screenshot",

	// The discovery entry point itself.
	"tool_search",

	// pi-web-access registers `web_search`/`web_fetch` inactive and turns them on when
	// `web_enable` runs. Declaring the loader — and only the loader — keeps the four
	// web tools out of every request until the model asks for them.
	"web_enable",

	// Handing a document to the page: the whole point of writing a report.
	"preview_file",

	// The execution contract. Five tools, not twelve: `task_focus` hands the model
	// the step lock, so it needs no separate list/next/granularity helpers.
	"task_plan",
	"task_focus",
	"task_update",
	"task_evidence",
	"task_complete",
] as const;

/**
 * A session has a recorded loadout once a run has declared tools in a system
 * message. Before that, the transcript only holds the user's message, so the
 * allowlist is still the right starting point.
 */
function hasRecordedToolLoadout(session: AgentSession): boolean {
	return session.sessionManager.getBranch().some(
		(entry) =>
			entry.type === "message" &&
			entry.message.role === "system" &&
			((entry.message.toolsAdded?.length ?? 0) > 0 || (entry.message.toolsRemoved?.length ?? 0) > 0),
	);
}

/**
 * Apply the allowlist to a freshly created runtime.
 *
 * New chat sessions get exactly the allowlist. Sessions that already recorded a
 * loadout keep their active tools (including anything tool_search loaded) and
 * only gain the allowlist, so a runtime rebuild never erases a previous choice.
 * Background automation sessions also preserve their tools: the `report` tool
 * registered for that run must stay active.
 */
export function applyBuiltinTools(
	session: AgentSession,
	options: { preserveExisting?: boolean } = {},
): void {
	const registered = new Set(session.getAllTools().map((tool) => tool.name));
	const allowlist = MILO_BUILTIN_TOOLS.filter((name) => registered.has(name));
	if (!options.preserveExisting && !hasRecordedToolLoadout(session)) {
		session.setActiveToolsByName(allowlist);
		return;
	}
	session.setActiveToolsByName([...new Set([...session.getActiveToolNames(), ...allowlist])]);
}
