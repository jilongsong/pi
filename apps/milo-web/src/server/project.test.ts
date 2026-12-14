// Image projection: the turn that just streamed carries its own bytes, a
// snapshot only references the transcript entry, and tool output stays text.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EventProjector, IMAGE_PLACEHOLDER, type StoredImage, toUiMessage } from "./project.ts";

const DATA = "iVBORw0KGgoAAAANSUhEUg==";

const userMessage = () => ({
	role: "user" as const,
	timestamp: 1,
	content: [
		{ type: "text" as const, text: "这张图里是什么" },
		{ type: "image" as const, data: DATA, mimeType: "image/png" },
	],
});

describe("image projection", () => {
	it("keeps the bytes inline for the live turn", () => {
		const message = toUiMessage("m1", userMessage(), { kind: "live" });
		assert.deepEqual(message?.blocks[1], {
			type: "image",
			image: { source: "inline", mimeType: "image/png", data: DATA },
		});
	});

	it("references the transcript entry and keeps the bytes on the side for a snapshot", () => {
		const images = new Map<string, StoredImage>();
		const message = toUiMessage("e1", userMessage(), { kind: "history", images }, { entryId: "e1" });
		assert.deepEqual(message?.blocks[1], {
			type: "image",
			image: { source: "transcript", mimeType: "image/png", entryId: "e1", index: 1 },
		});
		// The attachment route answers from this map; the key is the content position.
		assert.deepEqual(images.get("e1:1"), { data: DATA, mimeType: "image/png" });
	});

	it("addresses the image by content index, not by rendered block index", () => {
		const images = new Map<string, StoredImage>();
		const message = toUiMessage(
			"e2",
			{
				role: "user",
				timestamp: 1,
				// A block type the page does not render is dropped, so block 1 is content 2.
				content: [
					{ type: "text", text: "" },
					{ type: "unknown_block", value: 1 },
					{ type: "image", data: DATA, mimeType: "image/jpeg" },
				],
			},
			{ kind: "history", images },
			{ entryId: "e2" },
		);
		assert.deepEqual(message?.blocks[1], {
			type: "image",
			image: { source: "transcript", mimeType: "image/jpeg", entryId: "e2", index: 2 },
		});
		assert.ok(images.has("e2:2"));
	});

	it("shows a tool result image as one line of text", () => {
		const message = toUiMessage(
			"e3",
			{
				role: "toolResult",
				toolCallId: "call-1",
				isError: false,
				content: [{ type: "image", data: DATA, mimeType: "image/png" }],
			},
			{ kind: "placeholder" },
		);
		const block = message?.blocks[0];
		assert.equal(block?.type, "toolResult");
		assert.equal(block?.type === "toolResult" ? block.text : "", IMAGE_PLACEHOLDER);
	});

	it("inlines the image of a turn as the projector emits it", () => {
		const events = new EventProjector("s1").project({ type: "message_start", message: userMessage() });
		const message = events[0]?.kind === "message" ? events[0].message : undefined;
		assert.deepEqual(message?.blocks[1], {
			type: "image",
			image: { source: "inline", mimeType: "image/png", data: DATA },
		});
	});

	it("keeps the user text so the sidebar can title the session", () => {
		const message = toUiMessage("e4", userMessage(), { kind: "live" });
		const text = message?.blocks.map((block) => (block.type === "text" ? block.text : "")).join("");
		assert.equal(text, "这张图里是什么");
	});
});
