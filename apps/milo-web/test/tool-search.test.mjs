// Host tool_search: search inactive tools regardless of exposure and activate matches.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHostToolSearchTool } from "../src/server/tools/tool-search.ts";

const schema = { type: "object", properties: {}, additionalProperties: false };

function tool(name, description, exposure, namespace) {
	return { name, description, exposure, parameters: schema, ...(namespace ? { namespace } : {}) };
}

function fixture() {
	const tools = [
		tool("read", "Read files", "direct"),
		tool("browser_evaluate", "Run JavaScript in the active page", "deferred", {
			name: "browser",
			description: "Browser panel",
		}),
		tool("custom_direct", "A custom capability for tests", "direct"),
		tool("hidden_tool", "Never load this", "hidden"),
		tool("model_tool", "Model-only orchestrator", "model-only"),
	];
	let active = ["read"];
	return {
		tools,
		get active() {
			return active;
		},
		api: {
			getAllTools: () => tools,
			getActiveTools: () => active,
			setActiveTools: (names) => {
				active = [...names];
			},
		},
	};
}

test("loads a deferred tool by capability", async () => {
	const { api } = fixture();
	const search = createHostToolSearchTool(api);
	assert.equal(search.exposure, "model-only");
	assert.equal(search.defaultActive, true);
	assert.equal(search.reachesTools({}), "all");

	const result = await search.execute("call", { query: "javascript" }, undefined);
	assert.deepEqual(result.details.loaded, ["browser_evaluate"]);
	assert.deepEqual(api.getActiveTools(), ["read", "browser_evaluate"]);
	assert.match(result.content[0].text, /browser_evaluate/);
});

test("loads an inactive direct tool", async () => {
	const { api } = fixture();
	const search = createHostToolSearchTool(api);
	const result = await search.execute("call", { query: "custom capability" }, undefined);
	assert.deepEqual(result.details.loaded, ["custom_direct"]);
	assert.ok(api.getActiveTools().includes("custom_direct"));
});

test("never loads hidden or model-only tools", async () => {
	const { api } = fixture();
	const search = createHostToolSearchTool(api);
	const hidden = await search.execute("call", { query: "hidden" }, undefined);
	const modelOnly = await search.execute("call", { query: "model orchestrator" }, undefined);
	assert.deepEqual(hidden.details.loaded, []);
	assert.deepEqual(modelOnly.details.loaded, []);
	assert.deepEqual(api.getActiveTools(), ["read"]);
});

test("rejects an empty query and caps the limit", async () => {
	const { api } = fixture();
	const search = createHostToolSearchTool(api);
	await assert.rejects(() => search.execute("call", { query: "  " }, undefined), /query must not be empty/);
	const result = await search.execute("call", { query: "tool", limit: 999 }, undefined);
	assert.ok(result.details.loaded.length <= 20);
});
