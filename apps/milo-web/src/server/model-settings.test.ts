// What the model editor writes into models.json: limits, the reasoning flag, and
// the modality list that decides whether the composer may attach images.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { applyModelEdit, buildModelSettings, type ModelsJsonConfig } from "./model-settings.ts";

function config(): ModelsJsonConfig {
	return {
		providers: {
			e2e: {
				name: "E2E",
				api: "openai-completions",
				baseUrl: "http://127.0.0.1:1/v1",
				models: [{ id: "custom-model", name: "Custom", input: ["text"] }],
				modelOverrides: { "builtin-model": { contextWindow: 8000 } },
			},
		},
	};
}

describe("model edits", () => {
	it("turns images on for a custom model by writing the kernel's modality list", () => {
		const file = config();
		applyModelEdit(file, "e2e", "custom-model", { images: true }, false);
		const model = file.providers.e2e?.models?.find((entry) => entry.id === "custom-model");
		assert.deepEqual(model?.input, ["text", "image"]);
	});

	it("turns images off again the same way", () => {
		const file = config();
		applyModelEdit(file, "e2e", "custom-model", { images: true }, false);
		applyModelEdit(file, "e2e", "custom-model", { images: false }, false);
		const model = file.providers.e2e?.models?.find((entry) => entry.id === "custom-model");
		assert.deepEqual(model?.input, ["text"]);
	});

	it("leaves the modality list alone when the patch does not mention it", () => {
		const file = config();
		applyModelEdit(file, "e2e", "custom-model", { maxTokens: 4096 }, false);
		const model = file.providers.e2e?.models?.find((entry) => entry.id === "custom-model");
		assert.deepEqual(model?.input, ["text"]);
		assert.equal(model?.maxTokens, 4096);
	});

	it("applies to a builtin model through its override", () => {
		const file = config();
		applyModelEdit(file, "e2e", "builtin-model", { images: true }, true);
		assert.deepEqual(file.providers.e2e?.modelOverrides?.["builtin-model"], {
			contextWindow: 8000,
			input: ["text", "image"],
		});
	});

	it("creates a new model with the flag already set", () => {
		const file = config();
		applyModelEdit(file, "e2e", "fresh-model", { images: true, name: "Fresh" }, false);
		const model = file.providers.e2e?.models?.find((entry) => entry.id === "fresh-model");
		assert.deepEqual(model, { id: "fresh-model", name: "Fresh", input: ["text", "image"] });
	});
});

describe("model settings view", () => {
	/** Only the three getters buildModelSettings reads; the cast keeps the test honest about that. */
	function runtime(input: readonly ("text" | "image")[]): ModelRuntime {
		const model = {
			provider: "e2e",
			id: "custom-model",
			name: "Custom",
			reasoning: false,
			contextWindow: 8000,
			maxTokens: 2048,
			input,
		};
		return {
			getProviders: () => [{ id: "e2e", name: "E2E", baseUrl: "http://127.0.0.1:1/v1" }],
			getModels: () => [model],
			getProviderAuthStatus: () => ({ configured: true }),
		} as unknown as ModelRuntime;
	}

	it("reports image capability from the composed model, not from models.json", () => {
		const textOnly = buildModelSettings(runtime(["text"]), config());
		assert.equal(textOnly.providers[0]?.models[0]?.images, false);
		const vision = buildModelSettings(runtime(["text", "image"]), config());
		assert.equal(vision.providers[0]?.models[0]?.images, true);
	});

	it("still reports where the entry came from", () => {
		const settings = buildModelSettings(runtime(["text", "image"]), config());
		assert.equal(settings.providers[0]?.models[0]?.source, "custom");
	});
});
