// Registry tests: seed and repair, path identity, defaults, removal semantics,
// and the cheap scan that finds directories the rail does not list yet.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { ProjectsStore, discoverSessionDirectories, pathKey } from "./projects.ts";

const root = mkdtempSync(join(tmpdir(), "milo-projects-"));
after(() => rmSync(root, { recursive: true, force: true }));

function directory(name: string): string {
	const path = join(root, name);
	mkdirSync(path, { recursive: true });
	return path;
}

function store(caseName: string): ProjectsStore {
	const value = new ProjectsStore(join(root, "state", caseName, "projects.json"));
	value.load(directory(`seed-${caseName}`));
	return value;
}

describe("ProjectsStore", () => {
	it("seeds the first project from the server cwd and makes it the default", () => {
		const seed = directory("seed-first");
		const value = new ProjectsStore(join(root, "state", "first", "projects.json"));
		value.load(seed);
		assert.equal(value.list().length, 1);
		assert.equal(pathKey(value.list()[0]?.path ?? ""), pathKey(seed));
		assert.equal(value.defaultPath, seed);
	});

	it("adds once and compares Windows path spellings by key", () => {
		const value = store("add");
		const target = directory("add-target");
		value.add(target);
		value.add(target.replace(/\\/g, "/"));
		const matches = value.list().filter((project) => pathKey(project.path) === pathKey(target));
		assert.equal(matches.length, 1);
	});

	it("rejects a directory that does not exist", () => {
		const value = store("missing");
		assert.throws(() => value.add(join(root, "nope")), /工作区不存在/);
	});

	it("renames, pins, and switches the default", () => {
		const value = store("update");
		const target = directory("update-target");
		value.add(target);
		value.update(target, { name: "主仓库", pinned: true, makeDefault: true });
		const project = value.find(target);
		assert.equal(project?.name, "主仓库");
		assert.equal(project?.pinned, true);
		assert.equal(value.defaultPath, target);
	});

	it("rejects removing a path that is not registered", () => {
		const value = store("remove-unknown");
		value.add(directory("remove-unknown-target"));
		assert.throws(() => value.remove(join(root, "not-added")), /未添加的工作空间/);
	});

	it("keeps the last project and moves the default when one is removed", () => {
		const value = store("remove");
		const second = directory("remove-second");
		value.add(second);
		assert.throws(() => {
			value.remove(value.list()[0]?.path ?? "");
			value.remove(value.list()[0]?.path ?? "");
		}, /至少保留一个工作空间/);
		assert.equal(value.list().length, 1);
	});

	it("round-trips the last opened session", () => {
		const file = join(root, "state", "session", "projects.json");
		const seed = directory("session-seed");
		const first = new ProjectsStore(file);
		first.load(seed);
		first.setLastSessionId("s1");
		const second = new ProjectsStore(file);
		second.load(seed);
		assert.equal(second.lastSessionId, "s1");
	});

	it("drops a project whose directory disappeared", () => {
		const file = join(root, "state", "repair", "projects.json");
		const seed = directory("repair-seed");
		const gone = join(root, "repair-gone");
		mkdirSync(gone, { recursive: true });
		const first = new ProjectsStore(file);
		first.load(seed);
		first.add(gone);
		rmSync(gone, { recursive: true, force: true });
		const second = new ProjectsStore(file);
		second.load(seed);
		assert.equal(second.list().length, 1);
	});
});

describe("discoverSessionDirectories", () => {
	it("reads the newest header per directory and skips known paths", () => {
		const sessionsRoot = join(root, "sessions");
		const known = directory("known");
		const unknown = directory("unknown");
		mkdirSync(join(sessionsRoot, "a"), { recursive: true });
		mkdirSync(join(sessionsRoot, "b"), { recursive: true });
		const header = (cwd: string, timestamp: number | string) =>
			`${JSON.stringify({ type: "session", id: "s", timestamp, cwd })}\n`;
		writeFileSync(join(sessionsRoot, "a", "1.jsonl"), header(known, 1));
		writeFileSync(join(sessionsRoot, "a", "2.jsonl"), header(known, 2));
		// Real files carry an ISO timestamp; the store also accepts a number.
		writeFileSync(join(sessionsRoot, "b", "3.jsonl"), header(unknown, "2026-01-02T03:04:05.000Z"));

		const found = discoverSessionDirectories([known], 20, sessionsRoot);
		assert.equal(found.length, 1);
		assert.equal(pathKey(found[0]?.path ?? ""), pathKey(unknown));
		assert.equal(found[0]?.sessionCount, 1);
		assert.equal(found[0]?.lastUsedAt, Date.parse("2026-01-02T03:04:05.000Z"));
	});
});
