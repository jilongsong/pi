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
	// The store already drops providers the page must not surface; a current model
	// outside that set is not selectable here, so the chip falls back to the
	// placeholder instead of echoing a raw id the user cannot act on.
	const label =
		current?.name ??
		(provider !== undefined && providers.some((entry) => entry.id === provider) && model.length > 0
			? model
			: "选择模型");
	// Only models whose provider has a credential are listed; unconfigured providers
	// are set up in the settings page, not picked from here. The current model is
	// looked up above from the full list, so the chip keeps its name either way.
	const selectable = models.filter((item) => item.available);
	const configuredProviders = providers.filter((entry) => entry.configured).length;
	const groups = groupByProvider(selectable);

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
						className="flex h-7 max-w-[220px] items-center gap-1.5 px-1 text-[12px] text-muted-foreground transition-colors hover:text-foreground"
					>
					<span className="size-1.5 shrink-0 rounded-full bg-primary" />
					<span className="truncate">{label}</span>
					<ChevronDown className="size-3 shrink-0 opacity-60" />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" side="top" className="max-h-96 w-80 overflow-y-auto">
				{groups.map(([providerId, list], index) => (
					<div key={providerId}>
						{index > 0 ? <DropdownMenuSeparator /> : null}
						<DropdownMenuLabel className="text-[11px] uppercase tracking-wide text-muted-foreground">
							<span className="min-w-0 flex-1 truncate">{providerId}</span>
						</DropdownMenuLabel>
						{list.map((item) => {
							const selected = item.provider === provider && item.id === model;
							return (
								<DropdownMenuItem
									key={`${item.provider}:${item.id}`}
									disabled={busy}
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
									{selected ? <Check className="size-3.5 shrink-0 text-primary" /> : null}
								</DropdownMenuItem>
							);
						})}
					</div>
				))}
				{selectable.length === 0 ? (
					<div className="px-2 py-1.5 text-xs text-muted-foreground">
						{providers.length === 0 ? "没有可用模型" : "没有已配置的模型，请在系统设置中保存凭证"}
					</div>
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
					{providers.length > 0 ? (
						<div className="text-[11px] leading-4 text-muted-foreground/80">
							{configuredProviders}/{providers.length} 个提供方已配置凭证
						</div>
					) : null}
				</div>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
