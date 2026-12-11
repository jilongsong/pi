// Context usage is a function of the composer footer, not a header badge. The
// trigger shows the two numbers a user acts on; the popover breaks down the
// cumulative usage behind them.
import { Gauge } from "lucide-react";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/components/popover.tsx";

function formatTokens(value: number | null): string {
	if (value === null) return "?";
	if (value < 1000) return String(Math.round(value));
	if (value < 100_000) return `${(value / 1000).toFixed(1)}k`;
	return `${Math.round(value / 1000)}k`;
}

function formatCost(value: number): string {
	return `$${value.toFixed(value >= 1 ? 2 : 4)}`;
}

export function ContextMeter() {
	const context = useStore((state) => state.contextUsage);
	const usage = useStore((state) => state.usage) ?? {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		cost: 0,
	};
	if (!context) return null;

	const percent =
		context.percent ?? (context.tokens === null ? null : (context.tokens / context.contextWindow) * 100);
	const tone =
		percent === null
			? "text-muted-foreground"
			: percent >= 85
				? "text-destructive-text"
				: percent >= 60
					? "text-running-text"
					: "text-muted-foreground";
	const barTone =
		percent === null
			? "bg-muted-foreground/40"
			: percent >= 85
				? "bg-destructive-text"
				: percent >= 60
					? "bg-running-text"
					: "bg-primary";
	const billed = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
	const cachePromptTokens = usage.input + usage.cacheRead + usage.cacheWrite;
	const cacheHitRate = cachePromptTokens > 0 ? (usage.cacheRead / cachePromptTokens) * 100 : null;
	const title = `上下文 ${formatTokens(context.tokens)} / ${formatTokens(context.contextWindow)} tokens`;

	return (
		<Popover>
			<PopoverTrigger asChild>
				<button
					type="button"
					aria-label="上下文用量"
					title={title}
					className="flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2 text-[11px] leading-4 text-muted-foreground transition-colors hover:bg-secondary/70 hover:text-foreground"
				>
					<Gauge className={cn("size-3.5 shrink-0", tone)} />
					<span className={cn("font-mono tabular-nums", tone)}>
						{percent === null ? "—" : `${Math.round(percent)}%`}
					</span>
					<span className="font-mono tabular-nums text-muted-foreground/70">
						{formatTokens(context.tokens)}/{formatTokens(context.contextWindow)}
					</span>
				</button>
			</PopoverTrigger>
			<PopoverContent side="top" align="start" className="w-64 p-3">
				<div className="flex items-baseline justify-between gap-3">
					<span className="text-[12px] font-medium leading-5">上下文用量</span>
					<span className={cn("font-mono text-[11px] tabular-nums", tone)}>
						{percent === null ? "未知" : `${percent.toFixed(1)}%`}
					</span>
				</div>
				<div className="mt-2 h-1.5 overflow-hidden rounded-full bg-secondary">
					<div
						className={cn("h-full rounded-full transition-[width] duration-300", barTone)}
						style={{ width: `${percent === null ? 0 : Math.min(Math.max(percent, 0), 100)}%` }}
					/>
				</div>
				<div className="mt-1.5 flex items-baseline justify-between font-mono text-[11px] tabular-nums text-muted-foreground">
					<span>{formatTokens(context.tokens)}</span>
					<span>{formatTokens(context.contextWindow)}</span>
				</div>

				<div className="mt-3 space-y-1 border-t border-border/70 pt-2 text-[11px] leading-5">
					<div className="flex justify-between gap-3">
						<span className="text-muted-foreground">输入</span>
						<span className="font-mono tabular-nums">{formatTokens(usage.input)}</span>
					</div>
					<div className="flex justify-between gap-3">
						<span className="text-muted-foreground">输出</span>
						<span className="font-mono tabular-nums">{formatTokens(usage.output)}</span>
					</div>
					<div className="flex justify-between gap-3" title="缓存读 /（输入 + 缓存读 + 缓存写）">
						<span className="text-muted-foreground">缓存命中率</span>
						<span className="font-mono tabular-nums">
							{cacheHitRate === null ? "—" : `${cacheHitRate.toFixed(1)}%`}
						</span>
					</div>
					<div className="flex justify-between gap-3">
						<span className="text-muted-foreground">累计计费</span>
						<span className="font-mono tabular-nums">
							{formatTokens(billed)} tokens · {formatCost(usage.cost ?? 0)}
						</span>
					</div>
				</div>

			</PopoverContent>
		</Popover>
	);
}
