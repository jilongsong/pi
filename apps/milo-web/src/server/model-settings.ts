// Reads and writes the kernel's models.json, and merges that file with the
// effective runtime catalog. The page edits limits, models, and provider URLs;
// the kernel remains the validator and the only owner of credentials.
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getAgentDir, type ModelRuntime } from "@earendil-works/pi-coding-agent";
import type {
	ModelEdit,
	ModelProviderPatch,
	ModelSettingsModel,
	ModelSettingsProvider,
	ModelSettingsResponse,
	RemoteModel,
} from "../contract/api.ts";

type RawModel = { id: string; [key: string]: unknown };
type RawProvider = {
	name?: string;
	baseUrl?: string;
	api?: string;
	models?: RawModel[];
	modelOverrides?: Record<string, Record<string, unknown>>;
	[key: string]: unknown;
};
type RawConfig = {
	$schema?: string;
	providers: Record<string, RawProvider>;
	[key: string]: unknown;
};

export type ModelsJsonConfig = RawConfig;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function modelsJsonPath(): string {
	return join(getAgentDir(), "models.json");
}

export async function readModelsJsonText(): Promise<string | undefined> {
	try {
		return await readFile(modelsJsonPath(), "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}

export async function loadModelsJson(): Promise<RawConfig> {
	const text = await readModelsJsonText();
	if (text === undefined) return { providers: {} };
	let parsed: unknown;
	try {
		parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
	} catch (error) {
		throw new Error(`models.json 无法解析：${error instanceof Error ? error.message : String(error)}`);
	}
	if (!isRecord(parsed) || !isRecord(parsed.providers)) {
		throw new Error("models.json 的 providers 字段必须是对象");
	}
	return parsed as RawConfig;
}

export async function writeModelsJson(config: RawConfig): Promise<void> {
	const path = modelsJsonPath();
	await mkdir(dirname(path), { recursive: true });
	const body = `${JSON.stringify(config, null, 2)}\n`;
	const temporary = `${path}.${process.pid}.tmp`;
	await writeFile(temporary, body, "utf-8");
	try {
		await rename(temporary, path);
	} catch {
		// Windows can refuse rename over an open file; a direct write still keeps
		// the file coherent because only this process rewrites model config.
		await writeFile(path, body, "utf-8");
		await unlink(temporary).catch(() => undefined);
	}
}

export async function restoreModelsJson(text: string | undefined): Promise<void> {
	if (text === undefined) {
		await unlink(modelsJsonPath()).catch((error: NodeJS.ErrnoException) => {
			if (error.code !== "ENOENT") throw error;
		});
		return;
	}
	await writeFile(modelsJsonPath(), text, "utf-8");
}

/** Write a new provider entry into models.json; a provider that already exists is a caller error. */
export function createProviderEntry(
	config: RawConfig,
	providerId: string,
	fields: { name?: string; api: string; baseUrl: string },
): void {
	if (Object.hasOwn(config.providers, providerId)) {
		throw new Error(`Provider ${providerId} is already defined in models.json`);
	}
	config.providers[providerId] = {
		...(fields.name ? { name: fields.name } : {}),
		api: fields.api,
		baseUrl: fields.baseUrl,
	};
}

/** Remove a provider's models.json entry, resetting a builtin's overrides; false when there was none. */
export function removeProviderEntry(config: RawConfig, providerId: string): boolean {
	if (!Object.hasOwn(config.providers, providerId)) return false;
	delete config.providers[providerId];
	return true;
}

export function applyProviderPatch(config: RawConfig, providerId: string, patch: ModelProviderPatch): void {
	const provider = config.providers[providerId] ?? (config.providers[providerId] = {});
	for (const key of ["name", "baseUrl", "api"] as const) {
		const value = patch[key];
		if (value === undefined) continue;
		if (value.trim().length === 0) delete provider[key];
		else provider[key] = value.trim();
	}
}

function definedPatch(patch: ModelEdit): Record<string, unknown> {
	const next: Record<string, unknown> = {};
	for (const key of ["name", "contextWindow", "maxTokens", "reasoning"] as const) {
		const value = patch[key];
		if (value !== undefined) next[key] = value;
	}
	// `images` is the page's word for the kernel's input modality list; a model that
	// reads images reads text too, so the two states are the whole choice.
	if (patch.images !== undefined) next.input = patch.images ? ["text", "image"] : ["text"];
	return next;
}

export function applyModelEdit(
	config: RawConfig,
	providerId: string,
	modelId: string,
	patch: ModelEdit,
	existsInRuntime: boolean,
): void {
	const provider = config.providers[providerId] ?? (config.providers[providerId] = {});
	const values = definedPatch(patch);
	const custom = provider.models?.find((model) => model.id === modelId);
	if (custom) {
		Object.assign(custom, values);
		return;
	}
	if (existsInRuntime) {
		provider.modelOverrides ??= {};
		provider.modelOverrides[modelId] = {
			...(provider.modelOverrides[modelId] ?? {}),
			...values,
		};
		return;
	}
	provider.models ??= [];
	provider.models.push({ id: modelId, name: modelId, ...values });
}

export function removeModel(config: RawConfig, providerId: string, modelId: string): boolean {
	const provider = config.providers[providerId];
	if (!provider) return false;
	let removed = false;
	if (provider.models) {
		const next = provider.models.filter((model) => model.id !== modelId);
		removed = next.length !== provider.models.length;
		provider.models = next;
	}
	if (provider.modelOverrides && Object.hasOwn(provider.modelOverrides, modelId)) {
		delete provider.modelOverrides[modelId];
		removed = true;
	}
	return removed;
}

export function addImportedModel(
	config: RawConfig,
	providerId: string,
	model: RemoteModel,
	existsInRuntime: boolean,
): boolean {
	if (existsInRuntime) return false;
	const provider = config.providers[providerId] ?? (config.providers[providerId] = {});
	provider.models ??= [];
	if (provider.models.some((entry) => entry.id === model.id)) return false;
	const entry: RawModel = {
		id: model.id,
		name: model.name || model.id,
		...(model.contextWindow !== undefined ? { contextWindow: model.contextWindow } : {}),
		...(model.maxTokens !== undefined ? { maxTokens: model.maxTokens } : {}),
	};
	provider.models.push(entry);
	return true;
}

function modelSource(
	provider: RawProvider | undefined,
	modelId: string,
): { source: ModelSettingsModel["source"]; overridden: boolean } {
	const custom = provider?.models?.some((model) => model.id === modelId) === true;
	const overridden = provider?.modelOverrides !== undefined && Object.hasOwn(provider.modelOverrides, modelId);
	return { source: custom ? "custom" : overridden ? "override" : "builtin", overridden };
}

export function buildModelSettings(runtime: ModelRuntime, config: RawConfig): ModelSettingsResponse {
	const providers: ModelSettingsProvider[] = runtime.getProviders().map((provider) => {
		const raw = config.providers[provider.id];
		const status = runtime.getProviderAuthStatus(provider.id);
		const models = runtime
			.getModels(provider.id)
			.map((model) => {
				const { source, overridden } = modelSource(raw, model.id);
				return {
					id: model.id,
					name: model.name,
					contextWindow: model.contextWindow ?? 0,
					maxTokens: model.maxTokens ?? 0,
					reasoning: model.reasoning ?? false,
					images: model.input.includes("image"),
					source,
					overridden,
				};
			})
			.sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
		return {
			id: provider.id,
			name: provider.name,
			baseUrl: raw?.baseUrl ?? provider.baseUrl,
			api: raw?.api,
			configured: status.configured,
			...(status.source ? { source: status.source } : {}),
			...(status.label ? { label: status.label } : {}),
			custom: raw !== undefined,
			models,
		};
	});
	providers.sort((left, right) => {
		if (left.configured !== right.configured) return left.configured ? -1 : 1;
		return left.name.localeCompare(right.name) || left.id.localeCompare(right.id);
	});
	return { providers };
}

function valueOf(record: Record<string, unknown>, keys: readonly string[]): unknown {
	for (const key of keys) {
		const value = record[key];
		if (value !== undefined && value !== null && value !== "") return value;
	}
	return undefined;
}

function stringOf(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
	const value = valueOf(record, keys);
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

function numberOf(record: Record<string, unknown>, keys: readonly string[]): number | undefined {
	const value = valueOf(record, keys);
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function collectRemoteItems(value: unknown): unknown[] {
	if (Array.isArray(value)) return value;
	if (!isRecord(value)) return [];
	for (const key of ["data", "models", "result"]) {
		const candidate = value[key];
		if (Array.isArray(candidate)) return candidate;
		if (isRecord(candidate)) {
			const nested = collectRemoteItems(candidate);
			if (nested.length > 0) return nested;
		}
	}
	return [];
}

function parseRemoteModels(value: unknown): RemoteModel[] {
	const models = new Map<string, RemoteModel>();
	for (const item of collectRemoteItems(value)) {
		if (!isRecord(item)) continue;
		const rawId = stringOf(item, ["id", "model", "name"]);
		if (!rawId) continue;
		const id = rawId.replace(/^models\//, "");
		if (id.length === 0 || models.has(id)) continue;
		const display = stringOf(item, ["display_name", "displayName", "name"]);
		models.set(id, {
			id,
			name: display && !display.startsWith("models/") ? display : id,
			...(numberOf(item, ["context_length", "context_window", "contextWindow", "inputTokenLimit"])
				? {
						contextWindow: numberOf(item, [
							"context_length",
							"context_window",
							"contextWindow",
							"inputTokenLimit",
						]),
					}
				: {}),
			...(numberOf(item, ["max_output_tokens", "maxTokens", "outputTokenLimit"])
				? {
						maxTokens: numberOf(item, ["max_output_tokens", "maxTokens", "outputTokenLimit"]),
					}
				: {}),
		});
	}
	return [...models.values()].sort((left, right) => left.id.localeCompare(right.id));
}

/** Query a provider's model-list endpoint with the kernel-resolved auth. */
export async function fetchRemoteModels(runtime: ModelRuntime, providerId: string): Promise<RemoteModel[]> {
	const provider = runtime.getProvider(providerId);
	if (!provider) throw new Error(`Unknown provider ${providerId}`);
	const auth = await runtime.getAuth(providerId);
	const base = (auth?.auth.baseUrl ?? provider.baseUrl ?? "").replace(/\/+$/, "");
	if (!base) throw new Error("该提供方没有 baseUrl，无法拉取模型");
	const headers = new Headers();
	for (const [name, value] of Object.entries(provider.headers ?? {})) {
		if (typeof value === "string") headers.set(name, value);
	}
	for (const [name, value] of Object.entries(auth?.auth.headers ?? {})) {
		if (typeof value === "string") headers.set(name, value);
	}
	const apiKey = auth?.auth.apiKey;
	const anthropic = provider.id === "anthropic" || /anthropic\.com/i.test(base);
	const google = provider.id === "google" || /generativelanguage\.googleapis\.com/i.test(base);
	const hasAuthHeader = [...headers.keys()].some(
		(name) => name.toLowerCase() === "authorization" || name.toLowerCase() === "x-api-key",
	);

	let url: string;
	if (google) {
		const root = base.endsWith("/v1beta") ? base : `${base}/v1beta`;
		url = `${root}/models${apiKey ? `?key=${encodeURIComponent(apiKey)}` : ""}`;
	} else if (anthropic) {
		url = base.endsWith("/v1") ? `${base}/models` : `${base}/v1/models`;
		if (apiKey) {
			headers.set("x-api-key", apiKey);
			headers.set("anthropic-version", "2023-06-01");
		}
	} else {
		url = `${base}/models`;
		if (apiKey && !hasAuthHeader) headers.set("authorization", `Bearer ${apiKey}`);
	}

	const response = await fetch(url, {
		headers,
		signal: AbortSignal.timeout(15_000),
	});
	if (!response.ok) {
		const detail = (await response.text()).replace(/\s+/g, " ").trim().slice(0, 300);
		throw new Error(`拉取模型失败：HTTP ${response.status}${detail ? ` · ${detail}` : ""}`);
	}
	return parseRemoteModels(await response.json());
}
