import type {
	Automation,
	AutomationInput,
	AutomationPatch,
	AutomationRun,
	AutomationsResponse,
	Schedule,
	SchedulePreviewResponse,
} from "../contract/automations.ts";
import type { UiImage } from "../contract/events.ts";
import type {
	McpLoginResponse,
	McpLoginResult,
	McpProbeResponse,
	McpServerInput,
	McpServerPatch,
	McpSettingsResponse,
} from "../contract/mcp.ts";
import type { ExtensionToggle, ExtensionsResponse } from "../contract/extensions.ts";
import type { ConnectorDetail, ConnectorId, ConnectorList } from "../contract/connectors.ts";
import type { SkillsResponse } from "../contract/skills.ts";
import type { SuggestionsResponse } from "../contract/suggestions.ts";
import type { WorkbenchBoard, WorkbenchCardRequest, WorkbenchInputDecision } from "../contract/workbench.ts";
import type {
	AddProjectRequest,
	ApprovalDecision,
	CreateProviderRequest,
	ModelEdit,
	ModelProviderPatch,
	ModelsResponse,
	ModelSettingsResponse,
	ModelSummary,
	ProjectsResponse,
	PromptImage,
	RegenerateResponse,
	RemoteModel,
	SessionSnapshot,
	SessionsResponse,
	TreeResponse,
	UpdateProjectRequest,
} from "../contract/api.ts";

/**
 * A request the page made and the server refused. Carrying the status and the
 * route separately is what lets the page tell "the backend is restarting" from
 * "this session is gone" without parsing a message string.
 */
export class ApiFailure extends Error {
	readonly path: string;
	readonly status: number;
	/** The server's own explanation, when it sent one. */
	readonly detail: string;

	constructor(path: string, status: number, detail: string) {
		super(`${path} ${status}${detail ? ` ${detail}` : ""}`);
		this.name = "ApiFailure";
		this.path = path;
		this.status = status;
		this.detail = detail;
	}
}

/** Error bodies are `{ error }` almost everywhere; anything else is trimmed text. */
async function readDetail(response: Response): Promise<string> {
	try {
		const text = await response.text();
		try {
			const body: unknown = JSON.parse(text);
			if (body && typeof body === "object") {
				const error = (body as { error?: unknown }).error;
				if (typeof error === "string") return error;
			}
		} catch {
			// Not JSON: fall through to the raw text.
		}
		return text;
	} catch {
		return "";
	}
}

async function request(path: string, init?: RequestInit): Promise<Response> {
	const response = await fetch(path, init);
	if (!response.ok) throw new ApiFailure(path, response.status, await readDetail(response));
	return response;
}

function post(path: string, body?: unknown): Promise<Response> {
	return request(path, {
		method: "POST",
		...(body === undefined
			? {}
			: { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
	});
}

/** Automation requests all use the same small JSON helpers as the session routes. */
function automationPath(id: string, suffix = ""): string {
	return `/api/v1/automations/${encodeURIComponent(id)}${suffix}`;
}

export async function fetchAutomations(): Promise<AutomationsResponse> {
	return (await request("/api/v1/automations")).json() as Promise<AutomationsResponse>;
}

export async function createAutomation(input: AutomationInput): Promise<Automation> {
	return (await post("/api/v1/automations", input)).json() as Promise<Automation>;
}

export async function updateAutomation(id: string, patch: AutomationPatch): Promise<Automation> {
	return (await request(automationPath(id), {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(patch),
	})).json() as Promise<Automation>;
}

export async function deleteAutomation(id: string): Promise<void> {
	await request(automationPath(id), { method: "DELETE" });
}

export async function runAutomationNow(id: string): Promise<void> {
	await post(automationPath(id, "/run"));
}

export async function stopAutomation(id: string): Promise<void> {
	await post(automationPath(id, "/stop"));
}

export async function fetchAutomationRuns(id: string, before?: number): Promise<AutomationRun[]> {
	const query = before === undefined ? "" : `?before=${before}`;
	const response = await request(automationPath(id, `/runs${query}`));
	const body = (await response.json()) as { runs: AutomationRun[] };
	return body.runs;
}

export async function previewSchedule(schedule: Schedule): Promise<SchedulePreviewResponse> {
	return (await post("/api/v1/automations/preview", { schedule })).json() as Promise<SchedulePreviewResponse>;
}

function sessionPath(id: string, suffix = ""): string {
	return `/api/v1/sessions/${encodeURIComponent(id)}${suffix}`;
}

export async function fetchSnapshot(id: string): Promise<SessionSnapshot> {
	return (await request(sessionPath(id))).json() as Promise<SessionSnapshot>;
}

/** The empty state's rows: what this session's directory makes worth trying. */
export async function fetchSuggestions(id: string): Promise<SuggestionsResponse> {
	return (await request(sessionPath(id, "/suggestions"))).json() as Promise<SuggestionsResponse>;
}

export async function fetchSessions(): Promise<SessionsResponse> {
	return (await request("/api/v1/sessions")).json() as Promise<SessionsResponse>;
}

export async function fetchProjects(): Promise<ProjectsResponse> {
	return (await request("/api/v1/projects")).json() as Promise<ProjectsResponse>;
}

/** The workbench board: every project, every waiting request, every scheduled run. */
export async function fetchWorkbenchBoard(): Promise<WorkbenchBoard> {
	return (await request("/api/v1/workbench/board")).json() as Promise<WorkbenchBoard>;
}

/** Write one project card; the board refetch picks it up. */
export async function saveWorkbenchCard(input: WorkbenchCardRequest): Promise<void> {
	await post("/api/v1/workbench/projects", input);
}

/** Answer one waiting request; the session that asked owns the decision. */
export async function decideWorkbenchInput(id: string, decision: WorkbenchInputDecision["decision"]): Promise<void> {
	await post(`/api/v1/inputs/${encodeURIComponent(id)}/decide`, { decision });
}

/** Add a directory; the server returns the whole registry so counts stay consistent. */
export async function addProject(input: AddProjectRequest): Promise<ProjectsResponse> {
	return (await post("/api/v1/projects", input)).json() as Promise<ProjectsResponse>;
}

export async function updateProject(input: UpdateProjectRequest): Promise<ProjectsResponse> {
	return (await request("/api/v1/projects", {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(input),
	})).json() as Promise<ProjectsResponse>;
}

/** Remove the directory from the sidebar only; the server keeps its session files. */
export async function removeProject(path: string): Promise<ProjectsResponse> {
	return (await request("/api/v1/projects", {
		method: "DELETE",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ path }),
	})).json() as Promise<ProjectsResponse>;
}

export async function createSession(projectPath?: string): Promise<SessionSnapshot> {
	return (await post("/api/v1/sessions", projectPath ? { projectPath } : undefined)).json() as Promise<SessionSnapshot>;
}

/** Ensure the server has a runtime for this session; it never aborts another session's run. */
export async function openSession(id: string): Promise<SessionSnapshot> {
	return (await post(sessionPath(id, "/open"))).json() as Promise<SessionSnapshot>;
}

/** One prompt: text, optional images, and where it lands if the session is streaming. */
export interface PromptInput {
	text: string;
	images?: PromptImage[];
	streamingBehavior?: "steer" | "followUp";
	/** Browser tab metadata for this turn; the server parses it before it reaches the prompt. */
	browserContext?: unknown;
}

export async function sendPrompt(id: string, input: PromptInput): Promise<void> {
	await post(sessionPath(id, "/prompt"), {
		text: input.text,
		...(input.images && input.images.length > 0 ? { images: input.images } : {}),
		...(input.streamingBehavior ? { streamingBehavior: input.streamingBehavior } : {}),
		...(input.browserContext === undefined ? {} : { browserContext: input.browserContext }),
	});
}

/**
 * URL of one image in a message: the byte source for a reloaded transcript. The
 * server answers it out of the session entry, so nothing is uploaded twice.
 */
export function attachmentUrl(sessionId: string, image: Extract<UiImage, { source: "transcript" }>): string {
	return `/api/v1/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(image.entryId)}/${image.index}`;
}

export async function abortTurn(id: string): Promise<void> {
	await post(sessionPath(id, "/abort"));
}

export async function switchModel(
	id: string,
	provider: string,
	model: string,
	persist = true,
): Promise<{ model: ModelSummary; snapshot: SessionSnapshot }> {
	const response = await post(sessionPath(id, "/model"), { provider, id: model, persist });
	return (await response.json()) as { model: ModelSummary; snapshot: SessionSnapshot };
}

export async function setThinkingLevel(
	id: string,
	level: string,
	persist = true,
): Promise<SessionSnapshot> {
	const response = await post(sessionPath(id, "/thinking"), { level, persist });
	const body = (await response.json()) as { snapshot: SessionSnapshot };
	return body.snapshot;
}

export async function renameSession(id: string, name: string): Promise<void> {
	await request(sessionPath(id), {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ name }),
	});
}

export async function deleteSession(id: string): Promise<void> {
	await request(sessionPath(id), { method: "DELETE" });
}

export async function forkSession(
	id: string,
	entryId: string,
	position: "before" | "at" = "before",
): Promise<SessionSnapshot> {
	return (await post(sessionPath(id, "/fork"), { entryId, position })).json() as Promise<SessionSnapshot>;
}

export async function editMessage(
	id: string,
	entryId: string,
	content: string,
	resend = true,
	images: PromptImage[] = [],
): Promise<SessionSnapshot> {
	return (
		await post(sessionPath(id, `/messages/${encodeURIComponent(entryId)}/edit`), {
			content,
			resend,
			...(images.length > 0 ? { images } : {}),
		})
	).json() as Promise<SessionSnapshot>;
}

export async function regenerate(id: string, entryId: string): Promise<RegenerateResponse> {
	return (await post(sessionPath(id, `/messages/${encodeURIComponent(entryId)}/regenerate`))).json() as Promise<RegenerateResponse>;
}

export async function omitMessage(id: string, entryId: string): Promise<SessionSnapshot> {
	return (await post(sessionPath(id, `/messages/${encodeURIComponent(entryId)}/omit`))).json() as Promise<SessionSnapshot>;
}

export async function navigateTree(
	id: string,
	entryId: string,
	summarize = false,
): Promise<SessionSnapshot> {
	return (await post(sessionPath(id, "/navigate"), { entryId, summarize })).json() as Promise<SessionSnapshot>;
}

export async function compactSession(id: string, instructions?: string): Promise<SessionSnapshot> {
	return (await post(sessionPath(id, "/compact"), instructions ? { instructions } : {})).json() as Promise<SessionSnapshot>;
}

export async function clearQueue(id: string): Promise<SessionSnapshot> {
	return (await post(sessionPath(id, "/queue/clear"))).json() as Promise<SessionSnapshot>;
}

export async function fetchTree(id: string): Promise<TreeResponse> {
	return (await request(sessionPath(id, "/tree"))).json() as Promise<TreeResponse>;
}

export async function setTrust(id: string, trusted: boolean): Promise<SessionSnapshot> {
	return (await post(sessionPath(id, "/trust"), { trusted })).json() as Promise<SessionSnapshot>;
}

/** Skip every tool approval for the session's workspace, or restore asking. */
export async function setFullAccess(id: string, enabled: boolean): Promise<SessionSnapshot> {
	return (await post(sessionPath(id, "/full-access"), { enabled })).json() as Promise<SessionSnapshot>;
}

export async function decideApproval(
	id: string,
	approvalId: string,
	decision: ApprovalDecision,
): Promise<void> {
	await post(sessionPath(id, `/approvals/${encodeURIComponent(approvalId)}`), { decision });
}

/** A URL the browser can download directly; the server sets Content-Disposition. */
export function exportUrl(id: string, format: "html" | "jsonl"): string {
	return sessionPath(id, `/export?format=${format}`);
}

/** Every model the kernel can run for a session, with auth availability and provider state. */
export async function fetchModels(id: string): Promise<ModelsResponse> {
	return (await request(sessionPath(id, "/models"))).json() as Promise<ModelsResponse>;
}

export async function fetchModelSettings(): Promise<ModelSettingsResponse> {
	return (await request("/api/v1/model-settings")).json() as Promise<ModelSettingsResponse>;
}

export async function updateModelProvider(
	provider: string,
	patch: ModelProviderPatch,
): Promise<ModelSettingsResponse> {
	const response = await request(`/api/v1/model-settings/providers/${encodeURIComponent(provider)}`, {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(patch),
	});
	return (await response.json()) as ModelSettingsResponse;
}

/** Create a provider in models.json; api and baseUrl are required by the kernel's composer. */
export async function createModelProvider(
	request: CreateProviderRequest,
): Promise<ModelSettingsResponse> {
	const response = await post("/api/v1/model-settings/providers", request);
	return (await response.json()) as ModelSettingsResponse;
}

/** Delete the provider's models.json entry; builtin providers lose only their overrides. */
export async function deleteModelProvider(provider: string): Promise<ModelSettingsResponse> {
	const response = await request(`/api/v1/model-settings/providers/${encodeURIComponent(provider)}`, {
		method: "DELETE",
	});
	return (await response.json()) as ModelSettingsResponse;
}

export async function editModelConfig(
	provider: string,
	model: string,
	patch: ModelEdit,
): Promise<ModelSettingsResponse> {
	const response = await request(
		`/api/v1/model-settings/providers/${encodeURIComponent(provider)}/models/${encodeURIComponent(model)}`,
		{
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(patch),
		},
	);
	return (await response.json()) as ModelSettingsResponse;
}

export async function deleteModelConfig(provider: string, model: string): Promise<ModelSettingsResponse> {
	const response = await request(
		`/api/v1/model-settings/providers/${encodeURIComponent(provider)}/models/${encodeURIComponent(model)}`,
		{ method: "DELETE" },
	);
	return (await response.json()) as ModelSettingsResponse;
}

export async function fetchProviderModels(provider: string): Promise<RemoteModel[]> {
	const response = await post(
		`/api/v1/model-settings/providers/${encodeURIComponent(provider)}/fetch-models`,
	);
	const body = (await response.json()) as { models: RemoteModel[] };
	return body.models;
}

export async function importProviderModels(
	provider: string,
	models: RemoteModel[],
): Promise<ModelSettingsResponse & { imported: number; skipped: number }> {
	const response = await post(
		`/api/v1/model-settings/providers/${encodeURIComponent(provider)}/import-models`,
		{ models },
	);
	return (await response.json()) as ModelSettingsResponse & { imported: number; skipped: number };
}

export async function saveProviderApiKey(
	id: string,
	provider: string,
	apiKey: string,
): Promise<ModelsResponse> {
	const response = await post(
		sessionPath(id, `/providers/${encodeURIComponent(provider)}/api-key`),
		{ apiKey },
	);
	return (await response.json()) as ModelsResponse;
}

/** MCP servers live in files; every mutation answers with the re-read settings. */
function mcpPath(name?: string): string {
	return name === undefined ? "/api/v1/mcp" : `/api/v1/mcp/servers/${encodeURIComponent(name)}`;
}

export async function fetchMcpSettings(): Promise<McpSettingsResponse> {
	return (await request(mcpPath())).json() as Promise<McpSettingsResponse>;
}

export async function addMcpServer(input: McpServerInput): Promise<McpSettingsResponse> {
	return (await post(mcpPath(), input)).json() as Promise<McpSettingsResponse>;
}

export async function updateMcpServer(name: string, patch: McpServerPatch): Promise<McpSettingsResponse> {
	return (await request(mcpPath(name), {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(patch),
	})).json() as Promise<McpSettingsResponse>;
}

export async function removeMcpServer(name: string): Promise<McpSettingsResponse> {
	return (await request(mcpPath(name), { method: "DELETE" })).json() as Promise<McpSettingsResponse>;
}

/** Connects once with the server's real transport; slow servers answer slowly. */
export async function testMcpServer(name: string): Promise<McpProbeResponse> {
	return (await post(`${mcpPath(name)}/test`)).json() as Promise<McpProbeResponse>;
}

export async function startMcpLogin(name: string): Promise<McpLoginResponse> {
	return (await post(`${mcpPath(name)}/login`)).json() as Promise<McpLoginResponse>;
}

export async function fetchMcpLogin(id: string): Promise<McpLoginResult> {
	return (await request(`/api/v1/mcp/logins/${encodeURIComponent(id)}`)).json() as Promise<McpLoginResult>;
}

export async function submitMcpRedirect(id: string, url: string): Promise<void> {
	await post(`/api/v1/mcp/logins/${encodeURIComponent(id)}/redirect`, { url });
}

export async function cancelMcpLogin(id: string): Promise<void> {
	await request(`/api/v1/mcp/logins/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Applies changed `mcp.json` or skill files to the sessions that are not mid-run. */
export async function reloadSessions(): Promise<{ reloaded: number; busy: string[] }> {
	return (await post("/api/v1/sessions/reload")).json() as Promise<{ reloaded: number; busy: string[] }>;
}

/** The skills the open session loaded, plus the loader's diagnostics. */
export async function fetchSkills(): Promise<SkillsResponse> {
	return (await request("/api/v1/skills")).json() as Promise<SkillsResponse>;
}

/** The extensions the open session loaded, plus the loader's diagnostics. */
export async function fetchExtensions(): Promise<ExtensionsResponse> {
	return (await request("/api/v1/extensions")).json() as Promise<ExtensionsResponse>;
}

/** Enable or disable one extension; the response is the list as it now resolves. */
export async function toggleExtension(input: ExtensionToggle): Promise<ExtensionsResponse> {
	return (await post("/api/v1/extensions/toggle", input)).json() as Promise<ExtensionsResponse>;
}

/** Every configured connector, for the library's card list. */
export async function fetchConnectors(): Promise<ConnectorList> {
	return (await request("/api/v1/connectors")).json() as Promise<ConnectorList>;
}

/** One connector's own settings and recent activity. */
export async function fetchConnector(id: ConnectorId): Promise<ConnectorDetail> {
	return (await request(`/api/v1/connectors/${id}`)).json() as Promise<ConnectorDetail>;
}

/** Save connector settings; the server validates the patch against the connector's schema. */
export async function patchConnector(id: ConnectorId, patch: unknown): Promise<ConnectorDetail> {
	return (await request(`/api/v1/connectors/${id}`, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(patch),
	})).json() as Promise<ConnectorDetail>;
}

/** Turn a connector on or off without touching the rest of its settings. */
export async function toggleConnector(id: ConnectorId, enabled: boolean): Promise<ConnectorDetail> {
	return (await post(`/api/v1/connectors/${id}/toggle`, { enabled })).json() as Promise<ConnectorDetail>;
}

/** Send one test message through a connector, to `target` in that connector's vocabulary. */
export async function testConnector(id: ConnectorId, target: string): Promise<ConnectorDetail> {
	return (await post(`/api/v1/connectors/${id}/test`, { target })).json() as Promise<ConnectorDetail>;
}

/** Where to send the browser so the connector can sign a user in. */
export async function startConnectorAuthorization(id: ConnectorId): Promise<{ url: string }> {
	return (await post(`/api/v1/connectors/${id}/oauth/start`)).json() as Promise<{ url: string }>;
}
