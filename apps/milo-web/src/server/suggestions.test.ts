// The empty state must describe the directory it is actually in; these fixtures
// pin the two ends: a real Node repo and a folder that is not a project.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { suggestFor } from "./suggestions.ts";

function fixture(): string {
	return mkdtempSync(join(tmpdir(), "milo-suggestions-"));
}

describe("suggestFor", () => {
	it("reads scripts, lockfile and stack from a Node project", () => {
		const dir = fixture();
		try {
			writeFileSync(
				join(dir, "package.json"),
				JSON.stringify({
					scripts: { test: "vitest run", typecheck: "tsc --noEmit" },
					dependencies: { react: "^19.0.0" },
					devDependencies: { vite: "^8.0.0" },
				}),
			);
			writeFileSync(join(dir, "pnpm-lock.yaml"), "");
			writeFileSync(join(dir, "tsconfig.json"), "{}");
			writeFileSync(join(dir, "README.md"), "# app");
			mkdirSync(join(dir, ".git"));
			const result = suggestFor(dir);
			assert.deepEqual(result.badges, ["React", "Vite", "TypeScript", "Git"]);
			const ids = result.suggestions.map((suggestion) => suggestion.id);
			assert.deepEqual(ids, ["script-typecheck", "readme", "git", "structure"]);
			assert.equal(result.suggestions[0]?.label, "跑一遍 pnpm run typecheck");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("puts the project's own AGENTS.md first and drops the README row", () => {
		const dir = fixture();
		try {
			writeFileSync(join(dir, "AGENTS.md"), "# rules");
			writeFileSync(join(dir, "README.md"), "# app");
			const ids = suggestFor(dir).suggestions.map((suggestion) => suggestion.id);
			assert.equal(ids[0], "agents");
			assert.ok(!ids.includes("readme"));
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("offers the plain structure when the folder is not a project", () => {
		const dir = fixture();
		try {
			const result = suggestFor(dir);
			assert.deepEqual(result.badges, []);
			assert.deepEqual(
				result.suggestions.map((suggestion) => suggestion.id),
				["structure", "recent"],
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("never returns more than four rows", () => {
		const dir = fixture();
		try {
			writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "x", typecheck: "y", lint: "z" } }));
			writeFileSync(join(dir, "package-lock.json"), "");
			writeFileSync(join(dir, "AGENTS.md"), "");
			mkdirSync(join(dir, ".git"));
			mkdirSync(join(dir, "docs"));
			const result = suggestFor(dir);
			assert.equal(result.suggestions.length, 4);
			assert.equal(new Set(result.suggestions.map((suggestion) => suggestion.id)).size, 4);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
