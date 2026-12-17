// A tool result can carry pixels (a screenshot, a chart). A snapshot must
// reference the transcript entry instead of inlining base64, so these pin both
// projections and the map the attachment route reads.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UiBlock } from "../contract/events.ts";
import { toUiMessage, type StoredImage } from "./project.ts";

const IMAGE = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AARQA";

function toolResult(): unknown {
	return {
		role: "toolResult",
		toolCallId: "call-1",
		isError: false,
		timestamp: 1_700_000_000_000,
		content: [
			{ type: "text", text: "Screenshot captured." },
			{ type: "image", mimeType: "image/png", data: IMAGE },
		],
	};
}

function blockOf(message: ReturnType<typeof toUiMessage>): Extract<UiBlock, { type: "toolResult" }> {
	const block = message?.blocks.find((entry): entry is Extract<UiBlock, { type: "toolResult" }> => entry.type === "toolResult");
	assert.ok(block);
	return block;
}

describe("tool result images", () => {
	it("references the transcript entry for a reloaded snapshot", () => {
		const images = new Map<string, StoredImage>();
		const message = toUiMessage("m1", toolResult(), { kind: "history", images }, { entryId: "entry-1" });
		const block = blockOf(message);
		assert.equal(block.text, "Screenshot captured.");
		assert.deepEqual(block.images, [
			{ source: "transcript", mimeType: "image/png", entryId: "entry-1", index: 1 },
		]);
		// The bytes the attachment route serves, keyed by entry and content index.
		assert.equal(images.get("entry-1:1")?.data, IMAGE);
	});

	it("inlines the bytes for the turn that just streamed", () => {
		const message = toUiMessage("m1", toolResult(), { kind: "live" });
		const block = blockOf(message);
		assert.equal(block.images.length, 1);
		assert.deepEqual(block.images[0], { source: "inline", mimeType: "image/png", data: IMAGE });
	});

	it("keeps a text-only result unchanged apart from an empty image list", () => {
		const result = { role: "toolResult", toolCallId: "call-2", isError: false, content: "done", timestamp: 1 };
		const block = blockOf(toUiMessage("m2", result, { kind: "history", images: new Map() }, { entryId: "e2" }));
		assert.equal(block.text, "done");
		assert.deepEqual(block.images, []);
	});
});
