// The host's tool_search: the model's only way to expand its tool set.
//
// The kernel ships a tool_search too, but it only searches codemode/deferred
// tools. Milo deactivates direct tools outside the allowlist as well, so this
// version searches every registered, non-hidden tool that is not active yet.
// Loading still goes through the active set, so the result is recorded in the
// transcript and survives tree navigation/resume once the next call runs.
import type { CodemodeJsonSchema } from "@earendil-works/pi-codemode";
import { searchCatalog } from "@earendil-works/pi-codemode/discovery";
import { isMcpInputSchemaDeclarable } from "@earendil-works/pi-mcp";
import type {
	ExtensionAPI,
	InlineExtension,
	ToolDefinition,
	ToolInfo,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export const HOST_TOOL_SEARCH_NAME = "tool_search";

const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 20;

/** Exposures a model may load. model-only orchestrators and hidden tools stay out. */
const SEARCHABLE_EXPOSURES: ReadonlySet<ToolInfo["exposure"]> = new Set([
	"direct",
	"codemode",
	"deferred",
]);

const toolSearchParameters = Type.Object({
	query: Type.String({
		description: "Capability, tool name, or namespace, for example browser screenshot or mcp docs",
	}),
	limit: Type.Optional(
		Type.Number({ description: `Maximum number of tools to load; default ${DEFAULT_LIMIT}, max ${MAX_LIMIT}` }),
	),
});

interface ToolSearchDetails {
	loaded: string[];
}

export type ToolSearchApi = Pick<ExtensionAPI, "getAllTools" | "getActiveTools" | "setActiveTools">;

/** Build the tool definition; exported for tests and alternate hosts. */
export function createHostToolSearchTool(
	pi: ToolSearchApi,
): ToolDefinition<typeof toolSearchParameters, ToolSearchDetails> {
	return {
		name: HOST_TOOL_SEARCH_NAME,
		label: HOST_TOOL_SEARCH_NAME,
		description:
			"Search tools that are not loaded yet and load the best matches for your next call. Covers browser extras, MCP tools, and extension tools. Use it before saying a capability is unavailable.",
		promptSnippet: "Search for tools that are not loaded yet and load the matches",
		promptGuidelines: [
			"Before saying a capability is unavailable, search for it with tool_search.",
			"Loaded tools are available from your next call; include a namespace or tool name in the query when possible.",
		],
		parameters: toolSearchParameters,
		// Searching changes what the model sees; scripts do not need it.
		exposure: "model-only",
		// A tool_search call may reach any tool that is not declared yet.
		reachesTools: () => "all",
		defaultActive: true,
		async execute(_toolCallId, { query, limit }) {
			const text = query.trim();
			if (text === "") throw new Error("query must not be empty");
			const requested = limit ?? DEFAULT_LIMIT;
			if (!Number.isInteger(requested) || requested <= 0) throw new Error("limit must be a positive integer");
			const max = Math.min(requested, MAX_LIMIT);

			const active = pi.getActiveTools();
			const activeSet = new Set(active);
			const candidates = pi.getAllTools().filter(
				(tool) =>
					!activeSet.has(tool.name) &&
					SEARCHABLE_EXPOSURES.has(tool.exposure) &&
					isMcpInputSchemaDeclarable(tool.parameters),
			);
			const namespaces = [
				...new Map(
					candidates
						.flatMap((tool) => (tool.namespace ? [tool.namespace] : []))
						.map((namespace) => [namespace.name, namespace]),
				).values(),
			];
			const catalog = {
				tools: candidates.map((tool) => ({
					name: tool.name,
					description: tool.description,
					inputSchema: tool.parameters as CodemodeJsonSchema,
					namespace: tool.namespace?.name,
				})),
				namespaces,
			};

			const ranked = searchCatalog(catalog, text, max).map((tool) => tool.name);
			// BM25 splits camelCase, so "javascript" does not match "Run JavaScript".
			// Fill the remaining slots with a compact substring match; the ranked
			// matches stay first.
			const compact = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
			const fallback =
				compact.length < 2
					? []
					: candidates
							.filter((tool) =>
								`${tool.name} ${tool.description} ${tool.namespace?.name ?? ""}`
									.toLowerCase()
									.replace(/[^\p{L}\p{N}]+/gu, "")
									.includes(compact),
							)
							.map((tool) => tool.name);
			const loaded = [...new Set([...ranked, ...fallback])].slice(0, max);
			if (loaded.length > 0) pi.setActiveTools([...active, ...loaded]);

			const descriptions = new Map(candidates.map((tool) => [tool.name, tool.description]));
			const result =
				loaded.length === 0
					? "No matching tools found. Try a broader capability or a namespace name."
					: `Loaded ${loaded.length} tool(s). They are available from your next call:\n${loaded
							.map((name) => `- ${name}: ${(descriptions.get(name) ?? "").trim().split(/\r?\n/)[0]}`)
							.join("\n")}`;

			return { content: [{ type: "text", text: result }], details: { loaded } };
		},
	};
}

/** Inline extension that registers the host tool_search. */
export function createHostToolSearchExtension(): InlineExtension {
	return {
		name: "tool-search",
		factory(pi) {
			pi.registerTool(createHostToolSearchTool(pi));
		},
	};
}
