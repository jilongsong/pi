import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clampBounds, MIN_SIZE } from "../src/window-state.mjs";

const primary = { x: 0, y: 0, width: 1920, height: 1040 };
const secondary = { x: 1920, y: 0, width: 1280, height: 1024 };

describe("clampBounds", () => {
	it("ignores a missing or malformed size", () => {
		assert.equal(clampBounds(undefined, [primary]), null);
		assert.equal(clampBounds({ width: 0, height: 800 }, [primary]), null);
		assert.equal(clampBounds({ width: 1200 }, [primary]), null);
	});

	it("enforces the minimum size", () => {
		const bounds = clampBounds({ width: 400, height: 300 }, [primary]);
		assert.deepEqual(bounds, { width: MIN_SIZE.width, height: MIN_SIZE.height });
	});

	it("caps the size to the display work area", () => {
		const bounds = clampBounds({ width: 4000, height: 3000 }, [primary]);
		assert.deepEqual(bounds, { width: primary.width, height: primary.height });
	});

	it("keeps a position that is still on a display", () => {
		const bounds = clampBounds({ x: 100, y: 80, width: 1280, height: 860 }, [primary]);
		assert.deepEqual(bounds, { x: 100, y: 80, width: 1280, height: 860 });
	});

	it("drops a position that would be off-screen", () => {
		const bounds = clampBounds({ x: 5000, y: 4000, width: 1280, height: 860 }, [primary]);
		assert.deepEqual(bounds, { width: 1280, height: 860 });
	});

	it("picks the display that holds the window", () => {
		const bounds = clampBounds({ x: 2000, y: 100, width: 1000, height: 700 }, [primary, secondary]);
		assert.deepEqual(bounds, { x: 2000, y: 100, width: 1000, height: 700 });
	});

	it("falls back to the first display when no work area matches", () => {
		const bounds = clampBounds({ x: -4000, y: -4000, width: 1000, height: 700 }, [primary, secondary]);
		assert.deepEqual(bounds, { width: 1000, height: 700 });
	});
});
