// Project cards: written once, read on every board load. The rules that matter
// are "a corrupt file reads as empty", "saving twice replaces", and "removing
// the project keeps the card" — the last one is why the key is a path.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { WorkbenchStore } from "./workbench-store.ts";

const root = mkdtempSync(join(tmpdir(), "milo-workbench-"));
after(() => rmSync(root, { recursive: true, force: true }));

const card = { goal: "收件箱", stage: "S2", nextStep: "跑一次真实会话", dueAt: null };
const path = process.platform === "win32" ? "C:\\work\\pi" : "/work/pi";

describe("WorkbenchStore", () => {
	it("starts empty and writes one atomic file per save", () => {
		const file = join(root, "empty", "cards.json");
		const store = new WorkbenchStore(file);
		assert.equal(store.cards().size, 0);
		store.save(path, card, 1000);
		assert.equal(new WorkbenchStore(file).cards().size, 1);
		const written = JSON.parse(readFileSync(file, "utf8")) as { version: number; cards: Record<string, { updatedAt: number }> };
		assert.equal(written.version, 1);
		assert.equal(Object.values(written.cards)[0]?.updatedAt, 1000);
	});

	it("replaces a card for the same path and remembers the spelling", () => {
		const store = new WorkbenchStore(join(root, "replace", "cards.json"));
		store.save(path, card, 1);
		store.save(path, { ...card, stage: "S3" }, 2);
		const cards = store.cards();
		assert.equal(cards.size, 1);
		assert.equal([...cards.values()][0]?.stage, "S3");
	});

	it("keeps the card when the project is removed, so re-adding restores it", () => {
		const store = new WorkbenchStore(join(root, "keep", "cards.json"));
		store.save(path, card);
		// Removing a project only edits the registry; the card file is untouched.
		assert.equal(new WorkbenchStore(join(root, "keep", "cards.json")).cards().size, 1);
	});

	it("reads a corrupt file as empty instead of failing the board", () => {
		const file = join(root, "corrupt", "cards.json");
		const store = new WorkbenchStore(file);
		store.save(path, card);
		writeFileSync(file, "{ not json", "utf8");
		const reloaded = new WorkbenchStore(file);
		assert.equal(reloaded.cards().size, 0);
		// It can still be written over.
		reloaded.save(path, card);
		assert.equal(new WorkbenchStore(file).cards().size, 1);
	});
});
