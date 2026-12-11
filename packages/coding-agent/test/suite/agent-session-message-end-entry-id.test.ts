import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness.ts";

describe("message_end entry id", () => {
	let harness: Harness | undefined;

	afterEach(() => {
		harness?.cleanup();
	});

	it("names the session entry that persisted each message", async () => {
		harness = await createHarness();
		harness.setResponses([fauxAssistantMessage("ok")]);

		const events: Array<{ role: string; entryId: string | undefined }> = [];
		harness.session.subscribe((event) => {
			if (event.type === "message_end") {
				events.push({ role: event.message.role, entryId: event.entryId });
			}
		});

		await harness.session.prompt("hello");

		expect(events.map((event) => event.role)).toEqual(["system", "user", "assistant"]);
		for (const event of events) {
			expect(event.entryId).toBeTruthy();
			const entry = harness.sessionManager.getEntry(event.entryId ?? "");
			expect(entry?.type).toBe("message");
			if (entry?.type === "message") expect(entry.message.role).toBe(event.role);
		}
	});
});
