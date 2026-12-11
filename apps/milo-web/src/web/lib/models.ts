// Shared model labels and grouping used by the composer chip and settings.
import type { ModelSummary } from "../../contract/api.ts";

export const THINKING_LABELS: Record<string, string> = {
	off: "关闭",
	minimal: "极简",
	low: "低",
	medium: "中",
	high: "高",
	xhigh: "很高",
	max: "最大",
};

export function groupByProvider(models: ModelSummary[]): Array<[string, ModelSummary[]]> {
	const groups = new Map<string, ModelSummary[]>();
	for (const model of models) {
		const list = groups.get(model.provider);
		if (list) list.push(model);
		else groups.set(model.provider, [model]);
	}
	return [...groups.entries()];
}

export function formatTokenCount(value: number): string {
	return value >= 1000 ? `${Math.round(value / 1000)}k` : String(value);
}
