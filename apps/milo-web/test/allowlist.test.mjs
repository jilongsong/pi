// Allowlist application: exact for fresh sessions, additive for recorded loadouts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { applyBuiltinTools, MILO_BUILTIN_TOOLS } from "../src/server/tools/allowlist.ts";

function fakeSession({ registered, active, branch }) {
	let names = [...active];
	return {
		getAllTools: () => registered.map((name) => ({ name })),
		getActiveToolNames: () => names,
		setActiveToolsByName: (next) => {
			names = [...next];
		},
		sessionManager: { getBranch: () => branch },
		get active() {
			return names;
		},
	};
}

const registered = [
	...MILO_BUILTIN_TOOLS,
	"browser_evaluate",
	"custom_direct",
	"hidden_tool",
];

test("a fresh session gets exactly the allowlist", () => {
	const session = fakeSession({
		registered,
		active: ["read", "bash", "browser_evaluate", "custom_direct"],
		branch: [],
	});
	applyBuiltinTools(session);
	assert.deepEqual(session.active, [...MILO_BUILTIN_TOOLS]);
	assert.ok(session.active.includes("browser_screenshot"));
	assert.equal(session.active.includes("browser_evaluate"), false);
	assert.equal(session.active.includes("custom_direct"), false);
});

test("a session with a recorded loadout keeps its tools and gains the allowlist", () => {
	const session = fakeSession({
		registered,
		active: ["read", "browser_evaluate"],
		branch: [
			{
				type: "message",
				message: { role: "system", toolsAdded: [{ name: "browser_evaluate" }] },
			},
		],
	});
	applyBuiltinTools(session);
	assert.ok(session.active.includes("browser_evaluate"));
	assert.ok(session.active.includes("browser_screenshot"));
	assert.ok(session.active.includes("tool_search"));
});

test("unknown allowlist entries are ignored", () => {
	const session = fakeSession({ registered: ["read", "tool_search"], active: [], branch: [] });
	applyBuiltinTools(session);
	assert.deepEqual(session.active, ["read", "tool_search"]);
});

test("an automation session preserves tools such as report", () => {
	const session = fakeSession({
		registered: [...registered, "report"],
		active: ["report", "read"],
		branch: [],
	});
	applyBuiltinTools(session, { preserveExisting: true });
	assert.ok(session.active.includes("report"));
	assert.ok(session.active.includes("browser_screenshot"));
	assert.ok(session.active.includes("tool_search"));
});
