// A long conversation mounts a window, not the whole file. These pin the slice
// boundaries: the newest turns stay, older ones wait for a page.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { INITIAL_TURNS, threadWindow, TURNS_PER_PAGE } from "../src/web/lib/thread-window.ts";

describe("threadWindow", () => {
	it("shows a short thread whole", () => {
		const turns = Array.from({ length: 3 }, (_, id) => ({ id }));
		const window = threadWindow(turns, 0);
		assert.equal(window.hidden, 0);
		assert.equal(window.visible.length, 3);
	});

	it("mounts only the newest page of a long thread", () => {
		const turns = Array.from({ length: 120 }, (_, id) => ({ id }));
		const window = threadWindow(turns, 0);
		assert.equal(window.hidden, 120 - INITIAL_TURNS);
		assert.equal(window.visible.length, INITIAL_TURNS);
		assert.equal(window.visible[0]?.id, 120 - INITIAL_TURNS);
	});

	it("reveals exactly one page per click and stops at the first turn", () => {
		const turns = Array.from({ length: 120 }, (_, id) => ({ id }));
		assert.equal(threadWindow(turns, TURNS_PER_PAGE).hidden, 120 - INITIAL_TURNS - TURNS_PER_PAGE);
		const all = threadWindow(turns, TURNS_PER_PAGE * 10);
		assert.equal(all.hidden, 0);
		assert.equal(all.visible.length, 120);
	});

	it("treats a negative reveal as no reveal", () => {
		const turns = Array.from({ length: 100 }, (_, id) => ({ id }));
		assert.equal(threadWindow(turns, -5).hidden, 100 - INITIAL_TURNS);
	});
});
