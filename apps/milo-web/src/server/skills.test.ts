// Skills for the library page: what the session's loader holds, mapped to the
// small shape the page renders, and the diagnostics that explain a missing skill.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionHost } from "./session-host.ts";
import { Skills } from "./skills.ts";

type Loaded = {
	skills: Array<{
		name: string;
		description: string;
		filePath: string;
		disableModelInvocation: boolean;
		sourceInfo: { scope: string; origin: string };
	}>;
	diagnostics: Array<{ type: string; message: string; path?: string }>;
};

/** Only `currentId` and `skills` are read by the service. */
function fakeHost(sessionId: string | null, loaded: Loaded | Error): SessionHost {
	return {
		currentId: sessionId,
		skills: async () => {
			if (loaded instanceof Error) throw loaded;
			return loaded;
		},
	} as unknown as SessionHost;
}

function skill(name: string, scope: string, origin = "top-level", disableModelInvocation = false) {
	return {
		name,
		description: `${name} does something.`,
		filePath: `F:/skills/${name}/SKILL.md`,
		disableModelInvocation,
		sourceInfo: { scope, origin },
	};
}

describe("listing", () => {
	it("maps scopes and groups user before project before package", async () => {
		const skills = new Skills({
			host: fakeHost("session-1", {
				skills: [
					skill("from-package", "user", "package"),
					skill("project-one", "project"),
					skill("user-one", "user"),
					skill("temporary-one", "temporary"),
				],
				diagnostics: [],
			}),
		});
		const listed = await skills.describe();
		assert.deepEqual(
			listed.skills.map((entry) => [entry.name, entry.scope]),
			[
				["user-one", "user"],
				["project-one", "project"],
				["from-package", "package"],
				["temporary-one", "path"],
			],
		);
		assert.equal(listed.sessionId, "session-1");
	});

	it("marks a skill the model never sees", async () => {
		const skills = new Skills({
			host: fakeHost("session-1", { skills: [skill("manual-only", "user", "top-level", true)], diagnostics: [] }),
		});
		assert.equal((await skills.describe()).skills[0]?.modelVisible, false);
	});

	it("passes the loader's diagnostics through", async () => {
		const skills = new Skills({
			host: fakeHost("session-1", {
				skills: [],
				diagnostics: [
					{ type: "warning", message: "description is required", path: "F:/skills/a/SKILL.md" },
					{ type: "collision", message: 'name "a" collision', path: "F:/skills/b/SKILL.md" },
					{ type: "error", message: "Skill path does not exist", path: "F:/nope" },
				],
			}),
		});
		const listed = await skills.describe();
		assert.deepEqual(
			listed.diagnostics.map((diagnostic) => diagnostic.level),
			["warning", "collision", "error"],
		);
	});
});

describe("no session", () => {
	it("reports nothing to read instead of scanning directories", async () => {
		const skills = new Skills({ host: fakeHost(null, { skills: [], diagnostics: [] }) });
		assert.deepEqual(await skills.describe(), { skills: [], diagnostics: [], sessionId: null });
	});

	it("forgets a session that can no longer be asked", async () => {
		const skills = new Skills({ host: fakeHost("session-1", new Error("gone")) });
		assert.equal((await skills.describe()).sessionId, null);
	});
});
