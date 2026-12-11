// The model chip inside the composer. It is also the model settings surface:
// the dropdown lists every model the kernel can run, groups them by provider,
// and exposes the two settings that belong to the current model (thinking level
// and its limits). The list comes from /api/v1/models, so it includes models.json
// providers and their auth state.
import { Check, ChevronDown } from "lucide-react";
import { useState } from "react";
import type { ModelSummary } from "../../contract/api.ts";
import { setThinkingLevel, switchModel } from "../api.ts";
import { formatTokenCount, groupByProvider, THINKING_LABELS } from "../lib/models.ts";
import { isAllowedProvider } from "../lib/provider-allowlist.ts";
import { useStore } from "../store.ts";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "../ui/components/dropdown-menu.tsx";

export function ModelPicker() {
	const sessionId = useStore((state) => state.sessionId);
	const model = useStore((state) => state.model);
	const provider = useStore((state) => state.modelProvider);
	const models = useStore((state) => state.models);
	const providers = useStore((state) => state.providers);
	const thinkingLevel = useStore((state) => state.thinkingLevel);
	const availableThinkingLevels = useStore((state) => state.availableThinkingLevels);
	const setCurrentModel = useStore((state) => state.setCurrentModel);
	const loadCurrent = useStore((state) => state.loadCurrent);
	const setError = useStore((state) => state.setError);
	const [busy, setBusy] = useState(false);

	const current = models.find((item) => item.provider === provider && item.id === model);
	// A model outside the allowlist is not selectable here; the chip falls back to
	// the placeholder instead of echoing a raw id the user cannot act on.
	const label = current?.name ?? (isAllowedProvider(provider ?? "") && model.length > 0 ? model : "选择模型");
	const providerStatus = new Map(providers.map((entry) => [entry.id, entry]));
	// Only the allowlisted providers are surfaced; an unconfigured one among them
	// still contributes its models (marked 未配置) so the user can fill in a key.
	const visibleProviders = providers.filter(
		(entry) => isAllowedProvider(entry.id) || entry.id === provider,
	);
	const configuredProviders = visibleProviders.filter((entry) => entry.configured).length;
	const visibleProviderIds = new Set(visibleProviders.map((entry) => entry.id));
	const groups = groupByProvider(models).filter(([providerId]) => visibleProviderIds.has(providerId));

	const choose = async (target: ModelSummary): Promise<void> => {
		if (busy || (target.provider === provider && target.id === model)) return;
		setBusy(true);
		try {
			const applied = await switchModel(sessionId, target.provider, target.id);
			if (useStore.getState().sessionId === sessionId) {
				setCurrentModel(applied.model);
				loadCurrent(applied.snapshot);
			}
			setError(null);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	const chooseThinking = async (level: string): Promise<void> => {
		if (level === thinkingLevel || busy) return;
		setBusy(true);
		try {
			loadCurrent(await setThinkingLevel(sessionId, level));
			setError(null);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					className="flex h-7 max-w-[220px] items-center gap-1.5 rounded-lg px-2 text-[12px] text-muted-foreground transition-colors hover:bg-secondary/70 hover:text-foreground"
				>
					<span className="size-1.5 shrink-0 rounded-full bg-primary" />
					<span className="truncate">{label}</span>
					<ChevronDown className="size-3 shrink-0 opacity-60" />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" side="top" className="max-h-96 w-80 overflow-y-auto">
				{groups.map(([providerId, list], index) => {
					const status = providerStatus.get(providerId);
					return (
						<div key={providerId}>
							{index > 0 ? <DropdownMenuSeparator /> : null}
							<DropdownMenuLabel className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-muted-foreground">
								<span className="min-w-0 flex-1 truncate">{providerId}</span>
								{status && !status.configured ? (
									<span className="shrink-0 normal-case text-destructive/80">未配置</span>
								) : null}
							</DropdownMenuLabel>
							{list.map((item) => {
								const selected = item.provider === provider && item.id === model;
								return (
									<DropdownMenuItem
										key={`${item.provider}:${item.id}`}
										disabled={!item.available || busy}
										onSelect={() => void choose(item)}
										className="gap-2"
									>
										<span className="min-w-0 flex-1 truncate">{item.name}</span>
										<span className="shrink-0 text-[10px] text-muted-foreground/80">
											{formatTokenCount(item.contextWindow)}
										</span>
										{item.reasoning ? (
											<span className="shrink-0 rounded border border-border/70 px-1 text-[10px] text-muted-foreground">
												thinking
											</span>
										) : null}
										{!item.available ? (
											<span className="shrink-0 text-[10px] text-destructive/80">未配置密钥</span>
										) : null}
										{selected ? <Check className="size-3.5 shrink-0 text-primary" /> : null}
									</DropdownMenuItem>
								);
							})}
						</div>
					);
				})}
				{models.length === 0 ? (
					<div className="px-2 py-1.5 text-xs text-muted-foreground">没有可用模型</div>
				) : null}

				<DropdownMenuSeparator />
				<div className="space-y-2 px-2 py-1.5">
					{current ? (
						<div className="text-[11px] leading-5 text-muted-foreground">
							上下文 {formatTokenCount(current.contextWindow)} · 输出上限 {formatTokenCount(current.maxTokens)}
						</div>
					) : null}
					{availableThinkingLevels.length > 1 ? (
						<div>
							<div className="pb-1 text-[11px] leading-4 text-muted-foreground">思考等级</div>
							<div className="flex flex-wrap gap-1">
								{availableThinkingLevels.map((level) => (
									<button
										key={level}
										type="button"
										disabled={busy}
										onClick={() => void chooseThinking(level)}
										className={
											level === thinkingLevel
												? "rounded-md bg-selected px-1.5 py-0.5 text-[11px] text-foreground"
												: "rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-secondary/70 hover:text-foreground disabled:opacity-50"
										}
									>
										{THINKING_LABELS[level] ?? level}
									</button>
								))}
							</div>
						</div>
					) : null}
					<div className="text-[11px] leading-4 text-muted-foreground/80">
						{configuredProviders}/{visibleProviders.length} 个提供方已配置凭证
					</div>
				</div>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
