// The model page in system settings. Unlike the compact composer chip, this is
// the place to edit provider URLs, model limits, and the model catalog itself.
import {
	Check,
	ChevronDown,
	Loader2,
	Pencil,
	Plus,
	RefreshCw,
	Search,
	Trash2,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type {
	CreateProviderRequest,
	ModelSettingsModel,
	ModelSettingsProvider,
	ModelSettingsResponse,
	RemoteModel,
} from "../../contract/api.ts";
import {
	createModelProvider,
	deleteModelConfig,
	deleteModelProvider,
	editModelConfig,
	fetchModelSettings,
	fetchModels,
	fetchProviderModels,
	importProviderModels,
	saveProviderApiKey,
	setThinkingLevel,
	switchModel,
	updateModelProvider,
} from "../api.ts";
import { formatTokenCount, THINKING_LABELS } from "../lib/models.ts";
import { isAllowedProvider } from "../lib/provider-allowlist.ts";
import { cn } from "../lib/utils.ts";
import { failureText } from "../lib/failure.ts";
import { useStore } from "../store.ts";
import { Badge } from "../ui/components/badge.tsx";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "../ui/components/select.tsx";

type Draft = {
	id: string;
	name: string;
	contextWindow: string;
	maxTokens: string;
	reasoning: boolean;
	/** Whether the model takes image input; the composer's attach button follows it. */
	images: boolean;
};

const DEFAULT_CONTEXT = "128000";
const DEFAULT_MAX_TOKENS = "16384";

// The kernel's KnownApi values (packages/ai/src/types.ts). A saved value outside
// this list still shows in the select so the user can see and fix it.
const PROVIDER_APIS = [
	"openai-completions",
	"openai-responses",
	"azure-openai-responses",
	"openai-codex-responses",
	"anthropic-messages",
	"mistral-conversations",
	"bedrock-converse-stream",
	"google-generative-ai",
	"google-vertex",
] as const;

function apiOptions(current: string): readonly string[] {
	return (PROVIDER_APIS as readonly string[]).includes(current) || current.length === 0
		? PROVIDER_APIS
		: [...PROVIDER_APIS, current];
}

function toDraft(model?: ModelSettingsModel): Draft {
	return {
		id: model?.id ?? "",
		name: model?.name ?? "",
		contextWindow: String(model?.contextWindow ?? DEFAULT_CONTEXT),
		maxTokens: String(model?.maxTokens ?? DEFAULT_MAX_TOKENS),
		reasoning: model?.reasoning ?? false,
		images: model?.images ?? false,
	};
}

function sourceLabel(model: ModelSettingsModel): string | null {
	if (model.source === "custom") return "自定义";
	if (model.overridden) return "已覆盖";
	return null;
}

export function ModelSettings({ active }: { active: boolean }) {
	const sessionId = useStore((state) => state.sessionId);
	const currentProvider = useStore((state) => state.modelProvider);
	const currentModel = useStore((state) => state.model);
	const thinkingLevel = useStore((state) => state.thinkingLevel);
	const availableThinkingLevels = useStore((state) => state.availableThinkingLevels);
	const setCurrentModel = useStore((state) => state.setCurrentModel);
	const loadCurrent = useStore((state) => state.loadCurrent);
	const setModels = useStore((state) => state.setModels);

	const [providers, setProviders] = useState<ModelSettingsProvider[]>([]);
	const [providerId, setProviderId] = useState("");
	const [loading, setLoading] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [search, setSearch] = useState("");
	const [providerOpen, setProviderOpen] = useState(false);
	const [providerDraft, setProviderDraft] = useState({ name: "", baseUrl: "", api: "" });
	const [creating, setCreating] = useState(false);
	const [newProvider, setNewProvider] = useState<CreateProviderRequest>({ id: "", name: "", api: "openai-completions", baseUrl: "" });
	const [confirmDeleteProvider, setConfirmDeleteProvider] = useState(false);
	const [editor, setEditor] = useState<ModelSettingsModel | "new" | null>(null);
	const [apiKey, setApiKey] = useState("");
	const [editingKey, setEditingKey] = useState(false);
	const [remote, setRemote] = useState<RemoteModel[] | null>(null);
	const [selectedRemote, setSelectedRemote] = useState<Set<string>>(new Set());
	const [remoteQuery, setRemoteQuery] = useState("");

	const provider = providers.find((entry) => entry.id === providerId);
	const models = provider?.models ?? [];
	const current = models.find((entry) => entry.id === currentModel);
	const filteredModels = useMemo(() => {
		const query = search.trim().toLowerCase();
		if (!query) return models;
		return models.filter(
			(model) =>
				model.id.toLowerCase().includes(query) ||
				model.name.toLowerCase().includes(query),
		);
	}, [models, search]);
	const filteredRemote = useMemo(() => {
		const query = remoteQuery.trim().toLowerCase();
		if (!remote) return [];
		if (!query) return remote;
		return remote.filter(
			(model) =>
			model.id.toLowerCase().includes(query) || (model.name ?? model.id).toLowerCase().includes(query),
		);
	}, [remote, remoteQuery]);
	const importableRemote = useMemo(
		() => (remote ?? []).filter((model) => !models.some((entry) => entry.id === model.id)),
		[remote, models],
	);

	const applySettings = useCallback((response: ModelSettingsResponse) => {
		// Allowlisted builtins and every provider defined in models.json reach the page;
		// the rest of the kernel catalog stays hidden even though the kernel still knows it.
		setProviders(response.providers.filter((entry) => isAllowedProvider(entry.id, entry.custom)));
	}, []);

	const loadSettings = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			applySettings(await fetchModelSettings());
		} catch (cause) {
			setError(failureText(cause));
		} finally {
			setLoading(false);
		}
	}, [applySettings]);

	const refreshModelList = useCallback(async () => {
		if (!sessionId) return;
		try {
			setModels(await fetchModels(sessionId));
		} catch {
			// The settings page can still edit the config; the store catches up on
			// the next session event or tab switch.
		}
	}, [sessionId, setModels]);

	useEffect(() => {
		if (active) void loadSettings();
	}, [active, loadSettings]);

	useEffect(() => {
		if (providers.length === 0) return;
		const preferred =
			providers.find((entry) => entry.id === providerId) ??
			providers.find((entry) => entry.id === currentProvider) ??
			providers[0];
		setProviderId((previous) =>
			providers.some((entry) => entry.id === previous) ? previous : preferred.id,
		);
	}, [providers, providerId, currentProvider]);

	useEffect(() => {
		const next = providers.find((entry) => entry.id === providerId);
		if (!next) return;
		setProviderDraft({
			name: next.name,
			baseUrl: next.baseUrl ?? "",
			api: next.api ?? "",
		});
		setApiKey("");
		setEditingKey(false);
		setRemote(null);
		setSelectedRemote(new Set());
		setEditor(null);
		setCreating(false);
		setConfirmDeleteProvider(false);
		setError(null);
		// Notice is not cleared here: submitNewProvider and removeProvider switch the
		// selected provider and set their notice in the same batch.
	}, [providerId]);

	const chooseProvider = (id: string): void => {
		setProviderId(id);
		setProviderOpen(false);
		setError(null);
		setNotice(null);
	};

	const saveProvider = async (): Promise<void> => {
		if (!provider || busy) return;
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			const next = await updateModelProvider(provider.id, {
				name: providerDraft.name,
				baseUrl: providerDraft.baseUrl,
				api: providerDraft.api,
			});
			applySettings(next);
			setNotice("提供方设置已保存");
			await refreshModelList();
		} catch (cause) {
			setError(failureText(cause));
		} finally {
			setBusy(false);
		}
	};

	const submitNewProvider = async (): Promise<void> => {
		if (busy) return;
		const id = newProvider.id.trim();
		const baseUrl = newProvider.baseUrl.trim();
		if (id.length === 0) {
			setError("供应商 ID 不能为空");
			return;
		}
		if (baseUrl.length === 0) {
			setError("Base URL 不能为空");
			return;
		}
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			const response = await createModelProvider({ ...newProvider, id, baseUrl });
			applySettings(response);
			setCreating(false);
			setNewProvider({ id: "", name: "", api: "openai-completions", baseUrl: "" });
			setProviderId(id);
			setNotice(`已创建提供方 ${id}，接下来保存凭证并添加模型`);
			await refreshModelList();
		} catch (cause) {
			setError(failureText(cause));
		} finally {
			setBusy(false);
		}
	};

	const removeProvider = async (): Promise<void> => {
		if (!provider || busy) return;
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			const response = await deleteModelProvider(provider.id);
			const remaining = response.providers.filter((entry) => isAllowedProvider(entry.id, entry.custom));
			setProviders(remaining);
			setProviderId(remaining[0]?.id ?? "");
			setNotice(
				remaining.some((entry) => entry.id === provider.id)
					? "已重置该提供方的覆盖设置，内置模型恢复默认"
					: "提供方已删除",
			);
			await refreshModelList();
		} catch (cause) {
			setError(failureText(cause));
		} finally {
			setConfirmDeleteProvider(false);
			setBusy(false);
		}
	};

	const saveKey = async (): Promise<void> => {
		const value = apiKey.trim();
		if (!provider || value.length === 0 || busy) return;
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			setModels(await saveProviderApiKey(sessionId, provider.id, value));
			setApiKey("");
			setEditingKey(false);
			setNotice("密钥已保存，模型列表已刷新");
			await loadSettings();
		} catch (cause) {
			setError(failureText(cause));
		} finally {
			setBusy(false);
		}
	};

	const chooseModel = async (target: ModelSettingsModel): Promise<void> => {
		if (!provider || busy || !provider.configured) return;
		if (provider.id === currentProvider && target.id === currentModel) return;
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			const applied = await switchModel(sessionId, provider.id, target.id);
			if (useStore.getState().sessionId === sessionId) {
				setCurrentModel(applied.model);
				loadCurrent(applied.snapshot);
			}
			setNotice(`已切换到 ${applied.model.name}`);
		} catch (cause) {
			setError(failureText(cause));
		} finally {
			setBusy(false);
		}
	};

	const chooseThinking = async (level: string): Promise<void> => {
		if (busy || level === thinkingLevel) return;
		setBusy(true);
		setError(null);
		try {
			loadCurrent(await setThinkingLevel(sessionId, level));
		} catch (cause) {
			setError(failureText(cause));
		} finally {
			setBusy(false);
		}
	};

	const openPull = async (): Promise<void> => {
		if (!provider || busy) return;
		setBusy(true);
		setError(null);
		setNotice(null);
		setRemote(null);
		try {
			const result = await fetchProviderModels(provider.id);
			setRemote(result);
			setSelectedRemote(new Set(result.filter((model) => !models.some((entry) => entry.id === model.id)).map((model) => model.id)));
		} catch (cause) {
			setError(failureText(cause));
		} finally {
			setBusy(false);
		}
	};

	const importSelected = async (): Promise<void> => {
		if (!provider || selectedRemote.size === 0 || busy) return;
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			const response = await importProviderModels(
				provider.id,
				(remote ?? []).filter((model) => selectedRemote.has(model.id)),
			);
			applySettings(response);
			setRemote(null);
			setNotice(`已导入 ${response.imported} 个模型${response.skipped > 0 ? `，跳过 ${response.skipped} 个已存在模型` : ""}`);
			await refreshModelList();
		} catch (cause) {
			setError(failureText(cause));
		} finally {
			setBusy(false);
		}
	};

	const toggleRemote = (id: string): void => {
		setSelectedRemote((previous) => {
			const next = new Set(previous);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const selectAllRemote = (): void => {
		setSelectedRemote(
			selectedRemote.size === importableRemote.length
				? new Set()
				: new Set(importableRemote.map((model) => model.id)),
		);
	};

	const onModelSaved = (response: ModelSettingsResponse, message: string): void => {
		applySettings(response);
		setEditor(null);
		setNotice(message);
		void refreshModelList();
	};

	if (!active) return null;

	return (
		<div className="space-y-4">
			<div className="rounded-[14px] border border-border/70 bg-secondary/25 p-3">
				<div className="flex items-start justify-between gap-3">
					<div className="min-w-0">
						<div className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground/70">
							当前模型
						</div>
						<div className="mt-1 truncate text-[13px] font-medium">
							{current?.name ?? (currentModel || "尚未选择")}
						</div>
						<div className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground/80">
							{current ? `${provider?.id}/${current.id}` : currentProvider ?? ""}
						</div>
					</div>
					{current ? (
						<div className="shrink-0 text-right font-mono text-[10.5px] leading-5 text-muted-foreground">
							<div>{formatTokenCount(current.contextWindow)} ctx</div>
							<div>{formatTokenCount(current.maxTokens)} out</div>
						</div>
					) : null}
				</div>
				{availableThinkingLevels.length > 1 ? (
					<div className="mt-3 flex flex-wrap items-center gap-1">
						<span className="mr-1 text-[10.5px] text-muted-foreground">思考</span>
						{availableThinkingLevels.map((level) => (
							<button
								key={level}
								type="button"
								disabled={busy}
								onClick={() => void chooseThinking(level)}
								className={cn(
									"rounded-md px-1.5 py-0.5 text-[11px] transition-colors disabled:opacity-50",
									level === thinkingLevel
										? "bg-selected text-foreground"
										: "text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
								)}
							>
								{THINKING_LABELS[level] ?? level}
							</button>
						))}
					</div>
				) : null}
			</div>

			<div className="flex items-center gap-1.5">
				<Select value={providerId} onValueChange={chooseProvider}>
					<SelectTrigger className="h-8 min-w-0 flex-1 rounded-lg bg-secondary/30 text-[11.5px]">
						<SelectValue placeholder={loading ? "加载模型配置…" : "选择提供方"} />
					</SelectTrigger>
					<SelectContent>
						{providers.map((entry) => (
							<SelectItem key={entry.id} value={entry.id}>
								{entry.id}
								<span className="ml-2 text-[10px] text-muted-foreground/70">
									{entry.models.length} 个 · {entry.configured ? "已配置" : "未配置"}
								</span>
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				{provider ? (
					<Badge variant={provider.configured ? "success" : "outline"}>
						{provider.configured ? "已配置" : "未配置"}
					</Badge>
				) : null}
				<button
					type="button"
					onClick={() => {
						setCreating((value) => !value);
						setProviderOpen(false);
					}}
					className="flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground"
				>
					<Plus className="size-3.5" />
					新建供应商
				</button>
				{provider ? (
					<button
						type="button"
						onClick={() => {
							setProviderOpen((value) => !value);
							setCreating(false);
						}}
						className="flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground"
					>
						<ChevronDown className={cn("size-3.5 transition-transform", providerOpen ? "rotate-180" : "")} />
						提供方设置
					</button>
				) : null}
			</div>

			{creating ? (
				<div className="rounded-[14px] border border-primary/25 bg-primary/[0.025] p-3">
					<div className="flex items-center gap-2">
						<span className="text-[11.5px] font-medium">新建供应商</span>
						<button
							type="button"
							onClick={() => setCreating(false)}
							aria-label="取消新建"
							className="ml-auto grid size-5 place-items-center rounded-full text-muted-foreground hover:bg-secondary"
						>
							<X className="size-3" />
						</button>
					</div>
					<div className="mt-2 grid gap-2 sm:grid-cols-2">
						<label className="space-y-1">
							<span className="text-[10.5px] text-muted-foreground">供应商 ID</span>
							<input
								value={newProvider.id}
								onChange={(event) => setNewProvider((draft) => ({ ...draft, id: event.target.value }))}
								placeholder="my-provider"
								className="h-8 w-full rounded-lg border border-border/80 bg-background px-2.5 font-mono text-[11px] outline-none focus:shadow-[0_0_0_3px_rgba(0,113,227,0.12)]"
							/>
						</label>
						<label className="space-y-1">
							<span className="text-[10.5px] text-muted-foreground">显示名称</span>
							<input
								value={newProvider.name}
								onChange={(event) => setNewProvider((draft) => ({ ...draft, name: event.target.value }))}
								placeholder="留空使用 ID"
								className="h-8 w-full rounded-lg border border-border/80 bg-background px-2.5 text-[11.5px] outline-none focus:shadow-[0_0_0_3px_rgba(0,113,227,0.12)]"
							/>
						</label>
						<label className="space-y-1">
							<span className="text-[10.5px] text-muted-foreground">API 协议</span>
							<Select
								value={newProvider.api}
								onValueChange={(value) => setNewProvider((draft) => ({ ...draft, api: value }))}
							>
								<SelectTrigger className="h-8 w-full rounded-lg border border-border/80 bg-background font-mono text-[11px]">
									<SelectValue placeholder="选择协议" />
								</SelectTrigger>
								<SelectContent>
									{apiOptions(newProvider.api).map((api) => (
										<SelectItem key={api} value={api} className="font-mono text-[11px]">
											{api}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</label>
						<label className="space-y-1">
							<span className="text-[10.5px] text-muted-foreground">Base URL</span>
							<input
								value={newProvider.baseUrl}
								onChange={(event) => setNewProvider((draft) => ({ ...draft, baseUrl: event.target.value }))}
								placeholder="https://api.example.com/v1"
								className="h-8 w-full rounded-lg border border-border/80 bg-background px-2.5 font-mono text-[11px] outline-none focus:shadow-[0_0_0_3px_rgba(0,113,227,0.12)]"
							/>
						</label>
					</div>
					<div className="mt-2 flex items-center justify-between gap-3">
						<p className="text-[10px] leading-4 text-muted-foreground/70">
							创建后写入 models.json，然后保存凭证并添加模型。
						</p>
						<button
							type="button"
							disabled={busy || newProvider.id.trim().length === 0 || newProvider.baseUrl.trim().length === 0}
							onClick={() => void submitNewProvider()}
							className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 text-[11.5px] font-medium text-primary-foreground transition-all hover:brightness-110 disabled:bg-secondary disabled:text-muted-foreground/60"
						>
							{busy ? <Loader2 className="size-3 animate-spin" /> : null}
							创建
						</button>
					</div>
				</div>
			) : null}

			{providerOpen && provider ? (
				<div className="rounded-[14px] border border-border/70 p-3">
					<div className="grid gap-2 sm:grid-cols-2">
						<label className="space-y-1">
							<span className="text-[10.5px] text-muted-foreground">显示名称</span>
							<input
								value={providerDraft.name}
								onChange={(event) => setProviderDraft((draft) => ({ ...draft, name: event.target.value }))}
								placeholder={provider.name}
								className="h-8 w-full rounded-lg border border-border/80 bg-background px-2.5 text-[11.5px] outline-none focus:shadow-[0_0_0_3px_rgba(0,113,227,0.12)]"
							/>
						</label>
						<label className="space-y-1">
							<span className="text-[10.5px] text-muted-foreground">API 协议</span>
							<Select
								value={providerDraft.api}
								onValueChange={(value) => setProviderDraft((draft) => ({ ...draft, api: value }))}
							>
								<SelectTrigger className="h-8 w-full rounded-lg border border-border/80 bg-background font-mono text-[11px]">
									<SelectValue placeholder="使用默认协议" />
								</SelectTrigger>
								<SelectContent>
									{apiOptions(providerDraft.api).map((api) => (
										<SelectItem key={api} value={api} className="font-mono text-[11px]">
											{api}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</label>
						<label className="space-y-1 sm:col-span-2">
							<span className="text-[10.5px] text-muted-foreground">Base URL</span>
							<input
								value={providerDraft.baseUrl}
								onChange={(event) => setProviderDraft((draft) => ({ ...draft, baseUrl: event.target.value }))}
								placeholder="https://api.example.com/v1"
								className="h-8 w-full rounded-lg border border-border/80 bg-background px-2.5 font-mono text-[11px] outline-none focus:shadow-[0_0_0_3px_rgba(0,113,227,0.12)]"
							/>
						</label>
					</div>
					<div className="mt-2 flex items-center justify-between gap-3">
						<p className="text-[10px] leading-4 text-muted-foreground/70">
							留空使用内置默认值；保存后写入 models.json{provider.custom ? "" : " 的 provider 覆盖"}。
						</p>
						<div className="flex shrink-0 items-center gap-1.5">
							{provider.custom ? (
								<button
									type="button"
									disabled={busy}
									onClick={() => {
										if (confirmDeleteProvider) void removeProvider();
										else setConfirmDeleteProvider(true);
									}}
									className="flex h-8 items-center gap-1 rounded-lg px-2 text-[11px] text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
								>
									<Trash2 className="size-3" />
									{confirmDeleteProvider ? "确认删除" : "删除供应商"}
								</button>
							) : null}
							<button
								type="button"
								disabled={busy}
								onClick={() => void saveProvider()}
								className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 text-[11.5px] font-medium text-primary-foreground transition-all hover:brightness-110 disabled:bg-secondary disabled:text-muted-foreground/60"
							>
								{busy ? <Loader2 className="size-3 animate-spin" /> : null}
								保存设置
							</button>
						</div>
					</div>
				</div>
			) : null}

			{provider ? (
				<div className="rounded-[14px] border border-border/70 p-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-2">
							<span className="text-[12px] font-medium">提供方凭证</span>
							<Badge variant={provider.configured ? "success" : "outline"}>
								{provider.configured ? "已配置" : "未配置"}
							</Badge>
						</div>
						{provider.configured ? (
							<button
								type="button"
								onClick={() => setEditingKey((value) => !value)}
								className="text-[11px] text-muted-foreground transition-colors hover:text-foreground"
							>
								{editingKey ? "取消" : "更换密钥"}
							</button>
						) : null}
					</div>
					<div className="mt-1 text-[10.5px] leading-4 text-muted-foreground/70">
						{provider.source
							? `来源：${provider.source}${provider.label ? ` · ${provider.label}` : ""}`
							: "尚未检测到凭证；保存 API Key 后立即刷新该提供方的模型。"}
					</div>
					{!provider.configured || editingKey ? (
						<div className="mt-2 flex gap-1.5">
							<input
								type="password"
								autoComplete="off"
								value={apiKey}
								onChange={(event) => setApiKey(event.target.value)}
								onKeyDown={(event) => {
									if (event.key === "Enter") void saveKey();
								}}
								placeholder={provider.configured ? "输入新的 API Key" : "输入 API Key"}
								className="h-8 min-w-0 flex-1 rounded-lg border border-border/80 bg-background px-2.5 font-mono text-[11.5px] outline-none focus:shadow-[0_0_0_3px_rgba(0,113,227,0.12)] placeholder:font-sans"
							/>
							<button
								type="button"
								disabled={busy || apiKey.trim().length === 0}
								onClick={() => void saveKey()}
								className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 text-[11.5px] font-medium text-primary-foreground transition-all hover:brightness-110 disabled:bg-secondary disabled:text-muted-foreground/60"
							>
								{busy ? <Loader2 className="size-3 animate-spin" /> : null}
								保存
							</button>
						</div>
					) : null}
				</div>
			) : null}

			{error ? (
				<div className="rounded-lg border border-destructive/20 bg-destructive/[0.04] px-3 py-2 text-[11px] leading-5 text-destructive">
					{error}
				</div>
			) : null}
			{notice ? (
				<div className="rounded-lg border border-emerald-500/20 bg-emerald-500/[0.05] px-3 py-2 text-[11px] leading-5 text-[#1d7a34] dark:text-[#4cd964]">
					{notice}
				</div>
			) : null}

			{editor && provider ? (
				<ModelEditor
					// A new key per target: the draft is initialised once, so switching
					// models without remounting would show the previous model's limits.
					key={editor === "new" ? "new" : editor.id}
					provider={provider}
					model={editor === "new" ? undefined : editor}
					currentModelId={currentProvider === provider.id ? currentModel : undefined}
					onSaved={onModelSaved}
					onCancel={() => setEditor(null)}
				/>
			) : null}

			<div>
				<div className="mb-1.5 flex flex-wrap items-center gap-2">
					<div className="flex min-w-0 flex-1 items-center gap-1.5">
						<span className="text-[11px] font-medium text-muted-foreground">模型</span>
						<div className="relative min-w-0 max-w-[220px] flex-1">
							<Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground/60" />
							<input
								value={search}
								onChange={(event) => setSearch(event.target.value)}
								placeholder="搜索模型"
								className="h-7 w-full rounded-lg bg-secondary/40 pl-6 pr-2 text-[11px] outline-none placeholder:text-muted-foreground/60 focus:shadow-[0_0_0_2px_rgba(0,113,227,0.12)]"
							/>
						</div>
						<span className="text-[10px] text-muted-foreground/60">{models.length} 个</span>
					</div>
					<button
						type="button"
						disabled={busy || !provider}
						onClick={() => void openPull()}
						className="flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground disabled:opacity-50"
					>
						<RefreshCw className="size-3" />
						拉取模型
					</button>
					<button
						type="button"
						disabled={!provider}
						onClick={() => setEditor("new")}
						className="flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground disabled:opacity-50"
					>
						<Plus className="size-3" />
						添加模型
					</button>
				</div>

				{remote ? (
					<div className="mb-2 overflow-hidden rounded-[12px] border border-border/70">
						<div className="flex flex-wrap items-center gap-2 border-b border-border/60 bg-secondary/30 px-3 py-2">
							<span className="mr-auto text-[11px] font-medium">远程模型 · {remote.length}</span>
							{importableRemote.length > 0 ? (
								<button
									type="button"
									onClick={selectAllRemote}
									className="text-[10.5px] text-muted-foreground hover:text-foreground"
								>
									{selectedRemote.size === importableRemote.length ? "取消全选" : "全选可导入"}
								</button>
							) : null}
							<button
								type="button"
								disabled={busy || selectedRemote.size === 0}
								onClick={() => void importSelected()}
								className="rounded-md bg-primary px-2 py-0.5 text-[10.5px] font-medium text-primary-foreground disabled:bg-secondary disabled:text-muted-foreground/60"
							>
								导入 {selectedRemote.size}
							</button>
							<button
								type="button"
								aria-label="关闭远程模型"
								onClick={() => setRemote(null)}
								className="grid size-5 place-items-center rounded-full text-muted-foreground hover:bg-secondary"
							>
								<X className="size-3" />
							</button>
						</div>
						<div className="px-3 py-1.5">
							<input
								value={remoteQuery}
								onChange={(event) => setRemoteQuery(event.target.value)}
								placeholder="筛选远程模型"
								className="h-7 w-full rounded-md bg-secondary/30 px-2 text-[10.5px] outline-none placeholder:text-muted-foreground/60"
							/>
						</div>
						<div className="max-h-40 overflow-y-auto border-t border-border/60">
							{filteredRemote.map((model) => {
								const exists = models.some((entry) => entry.id === model.id);
								const checked = selectedRemote.has(model.id);
								return (
									<label
										key={model.id}
										className={cn(
											"flex items-center gap-2 px-3 py-1.5 text-[11px]",
											exists ? "text-muted-foreground/50" : "cursor-pointer hover:bg-secondary/35",
										)}
									>
										<input
											type="checkbox"
											disabled={exists}
											checked={checked}
											onChange={() => toggleRemote(model.id)}
											className="size-3.5 accent-[var(--primary)]"
										/>
										<span className="min-w-0 flex-1 truncate">{model.name ?? model.id}</span>
										<span className="truncate font-mono text-[9.5px] text-muted-foreground/60">{model.id}</span>
										{exists ? <span className="text-[9.5px]">已存在</span> : null}
									</label>
								);
							})}
							{filteredRemote.length === 0 ? (
								<div className="px-3 py-3 text-center text-[10.5px] text-muted-foreground">没有匹配的模型。</div>
							) : null}
						</div>
					</div>
				) : null}

				<div className="overflow-hidden rounded-[12px] border border-border/70">
					{filteredModels.map((model, index) => {
						const selected = model.id === currentModel && provider?.id === currentProvider;
						return (
							<div
								key={model.id}
								className={cn(
									"flex items-center gap-2 px-2.5 py-2 transition-colors",
									index > 0 ? "border-t border-border/60" : "",
									selected ? "bg-primary/[0.05]" : "hover:bg-secondary/35",
								)}
							>
								<button
									type="button"
									disabled={busy || !provider?.configured}
									onClick={() => void chooseModel(model)}
									title={!provider?.configured ? "该提供方尚未配置凭证" : "设为当前模型"}
									className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-not-allowed disabled:opacity-55"
								>
									<span className="grid size-4 shrink-0 place-items-center">
										{selected ? (
											<Check className="size-3.5 text-primary" />
										) : (
											<span className="size-2 rounded-full border border-border" />
										)}
									</span>
									<span className="min-w-0 flex-1">
										<span className="flex items-center gap-1.5">
											<span className="truncate text-[11.5px]">{model.name}</span>
											{sourceLabel(model) ? (
												<Badge variant="neutral" className="px-1 py-0 text-[9px]">
													{sourceLabel(model)}
												</Badge>
											) : null}
										</span>
										<span className="mt-0.5 block truncate font-mono text-[9.5px] text-muted-foreground/60">
											{model.id}
										</span>
									</span>
									<span className="shrink-0 font-mono text-[10px] text-muted-foreground">
										{formatTokenCount(model.contextWindow)} ctx
									</span>
									<span className="shrink-0 font-mono text-[10px] text-muted-foreground/70">
										{formatTokenCount(model.maxTokens)} out
									</span>
									{model.reasoning ? <Badge variant="neutral">思考</Badge> : null}
									{model.images ? <Badge variant="neutral">图片</Badge> : null}
								</button>
								<button
									type="button"
									aria-label={`编辑 ${model.name}`}
									onClick={() => setEditor(model)}
									className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground/70 transition-colors hover:bg-secondary hover:text-foreground"
								>
									<Pencil className="size-3" />
								</button>
							</div>
						);
					})}
					{filteredModels.length === 0 ? (
						<div className="px-3 py-5 text-center text-[10.5px] text-muted-foreground">
							{search ? "没有匹配的模型。" : "该提供方还没有模型，点“拉取模型”或“添加模型”。"}
						</div>
					) : null}
				</div>
			</div>

			<div className="flex items-center justify-between text-[10px] leading-4 text-muted-foreground/60">
				<span>修改模型限制会写入 models.json；内置模型使用 modelOverrides。</span>
				{loading ? <Loader2 className="size-3 animate-spin" /> : null}
			</div>
		</div>
	);
}

function ModelEditor({
	provider,
	model,
	currentModelId,
	onSaved,
	onCancel,
}: {
	provider: ModelSettingsProvider;
	model: ModelSettingsModel | undefined;
	currentModelId: string | undefined;
	onSaved: (response: ModelSettingsResponse, message: string) => void;
	onCancel: () => void;
}) {
	const [draft, setDraft] = useState<Draft>(() => toDraft(model));
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [confirmDelete, setConfirmDelete] = useState(false);

	const save = async (): Promise<void> => {
		const id = draft.id.trim();
		const contextWindow = Number(draft.contextWindow);
		const maxTokens = Number(draft.maxTokens);
		if (id.length === 0) {
			setError("模型 ID 不能为空");
			return;
		}
		if (!Number.isInteger(contextWindow) || contextWindow <= 0 || !Number.isInteger(maxTokens) || maxTokens <= 0) {
			setError("上下文和输出上限必须是正整数");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const response = await editModelConfig(provider.id, id, {
				name: draft.name.trim() || id,
				contextWindow,
				maxTokens,
				reasoning: draft.reasoning,
				images: draft.images,
			});
			onSaved(response, model ? "模型设置已保存" : "模型已添加");
		} catch (cause) {
			setError(failureText(cause));
		} finally {
			setBusy(false);
		}
	};

	const remove = async (): Promise<void> => {
		if (!model || busy) return;
		setBusy(true);
		setError(null);
		try {
			const response = await deleteModelConfig(provider.id, model.id);
			onSaved(response, model.overridden ? "已重置内置模型覆盖" : "模型已删除");
		} catch (cause) {
			setError(failureText(cause));
		} finally {
			setBusy(false);
		}
	};

	const isCurrentCustom = model?.source === "custom" && model.id === currentModelId;
	const canDelete = model !== undefined && (model.source !== "builtin" || model.overridden) && !isCurrentCustom;

	return (
		<div className="rounded-[14px] border border-primary/25 bg-primary/[0.025] p-3">
			<div className="flex items-center gap-2">
				<span className="text-[11.5px] font-medium">{model ? "编辑模型" : "添加模型"}</span>
				{model ? (
					<span className="font-mono text-[10px] text-muted-foreground/70">
						{model.source === "builtin" ? "内置模型" : model.source === "override" ? "覆盖内置模型" : "自定义模型"}
					</span>
				) : (
					<span className="text-[10px] text-muted-foreground/70">写入 {provider.id}</span>
				)}
				<button
					type="button"
					onClick={onCancel}
					aria-label="取消编辑"
					className="ml-auto grid size-5 place-items-center rounded-full text-muted-foreground hover:bg-secondary"
				>
					<X className="size-3" />
				</button>
			</div>
			<div className="mt-2 grid gap-2 sm:grid-cols-2">
				<label className="space-y-1">
					<span className="text-[10.5px] text-muted-foreground">模型 ID</span>
					<input
						value={draft.id}
						readOnly={model !== undefined}
						onChange={(event) => setDraft((value) => ({ ...value, id: event.target.value }))}
						placeholder="模型 API ID"
						className="h-8 w-full rounded-lg border border-border/80 bg-background px-2.5 font-mono text-[11px] outline-none read-only:bg-secondary/30 read-only:text-muted-foreground focus:shadow-[0_0_0_3px_rgba(0,113,227,0.12)]"
					/>
				</label>
				<label className="space-y-1">
					<span className="text-[10.5px] text-muted-foreground">显示名称</span>
					<input
						value={draft.name}
						onChange={(event) => setDraft((value) => ({ ...value, name: event.target.value }))}
						placeholder={draft.id || "模型名称"}
						className="h-8 w-full rounded-lg border border-border/80 bg-background px-2.5 text-[11.5px] outline-none focus:shadow-[0_0_0_3px_rgba(0,113,227,0.12)]"
					/>
				</label>
				<label className="space-y-1">
					<span className="text-[10.5px] text-muted-foreground">上下文窗口（tokens）</span>
					<input
						type="number"
						min={1}
						step={1}
						value={draft.contextWindow}
						onChange={(event) => setDraft((value) => ({ ...value, contextWindow: event.target.value }))}
						className="h-8 w-full rounded-lg border border-border/80 bg-background px-2.5 font-mono text-[11px] outline-none focus:shadow-[0_0_0_3px_rgba(0,113,227,0.12)]"
					/>
				</label>
				<label className="space-y-1">
					<span className="text-[10.5px] text-muted-foreground">最大输出（tokens）</span>
					<input
						type="number"
						min={1}
						step={1}
						value={draft.maxTokens}
						onChange={(event) => setDraft((value) => ({ ...value, maxTokens: event.target.value }))}
						className="h-8 w-full rounded-lg border border-border/80 bg-background px-2.5 font-mono text-[11px] outline-none focus:shadow-[0_0_0_3px_rgba(0,113,227,0.12)]"
					/>
				</label>
			</div>
			<div className="mt-2 flex items-center gap-4">
				<label className="flex w-fit items-center gap-1.5 text-[11px] text-muted-foreground">
					<input
						type="checkbox"
						checked={draft.reasoning}
						onChange={(event) => setDraft((value) => ({ ...value, reasoning: event.target.checked }))}
						className="size-3.5 accent-[var(--primary)]"
					/>
					支持思考
				</label>
				<label
					className="flex w-fit items-center gap-1.5 text-[11px] text-muted-foreground"
					title="勾上后输入条可以贴图；内核按这个标记决定是否把图片发给模型"
				>
					<input
						type="checkbox"
						checked={draft.images}
						onChange={(event) => setDraft((value) => ({ ...value, images: event.target.checked }))}
						className="size-3.5 accent-[var(--primary)]"
					/>
					支持图片输入
				</label>
			</div>
			{error ? <div className="mt-2 text-[10.5px] leading-4 text-destructive">{error}</div> : null}
			<div className="mt-2 flex items-center justify-end gap-1.5">
				{canDelete ? (
					<button
						type="button"
						disabled={busy}
						onClick={() => {
							if (confirmDelete) void remove();
							else setConfirmDelete(true);
						}}
						className="mr-auto flex h-7 items-center gap-1 rounded-lg px-2 text-[10.5px] text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
					>
						<Trash2 className="size-3" />
						{confirmDelete ? "确认删除" : model?.overridden ? "重置覆盖" : "删除模型"}
					</button>
				) : null}
				<button
					type="button"
					onClick={onCancel}
					className="h-7 rounded-lg px-2 text-[11px] text-muted-foreground transition-colors hover:bg-secondary"
				>
					取消
				</button>
				<button
					type="button"
					disabled={busy}
					onClick={() => void save()}
					className="flex h-7 items-center gap-1.5 rounded-lg bg-primary px-3 text-[11px] font-medium text-primary-foreground transition-all hover:brightness-110 disabled:bg-secondary disabled:text-muted-foreground/60"
				>
					{busy ? <Loader2 className="size-3 animate-spin" /> : null}
					保存
				</button>
			</div>
		</div>
	);
}
