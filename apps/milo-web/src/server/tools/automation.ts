// The convention a background run follows: a system-prompt section that tells
// the model it was started by an automation, and a `report` tool that carries
// the structured conclusion. Only automation sessions get either.
import type { InlineExtension } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { AutomationReport } from "../../contract/automations.ts";
import { formatInstant } from "../schedule.ts";

/** Everything one run needs to know about itself and to hand back its result. */
export type AutomationRunContext = {
	readonly name: string;
	readonly scheduledAt: number;
	readonly timeZone: string;
	/** 1 for the first run; lets the model say "这是第一次" without reading history. */
	readonly runNumber: number;
	/** Recent `state.md` lines, newest last. */
	readonly recent: readonly string[];
	/** Tools allowed on top of the read-only baseline, from the access tier. */
	readonly allowedTools: readonly string[];
	/** True when the tier skips approvals entirely. */
	readonly fullAccess: boolean;
	/** Whether this tier may call MCP tools; the read-only tier refuses them. */
	readonly allowMcp: boolean;
	/** Called when the model uses `report`; the runner reads it after settlement. */
	onReport(report: AutomationReport): void;
};

const NO_REPORT_GUIDANCE = "调用一次 report 结束本次运行。";

/** The section appended to the system prompt for the duration of one run. */
export function buildRunSection(context: AutomationRunContext): string {
	const when = formatInstant(context.scheduledAt, context.timeZone);
	const history =
		context.recent.length === 0
			? "（这是第一次运行，没有历史结论。）"
			: context.recent.map((line) => `- ${line}`).join("\n");
	return [
		"",
		"## 本次运行",
		`你由自动化「${context.name}」在第 ${context.runNumber} 次运行时启动，计划时间 ${when}（${context.timeZone}）。`,
		"没有人在旁边实时看着这次运行。",
		"",
		"最近的运行结论：",
		history,
		"",
		"## 运行要求",
		`- ${NO_REPORT_GUIDANCE}`,
		"- 正文只写给用户看的内容：不要复述本段说明，不要解释自己在执行自动化。",
		"- 没有新内容时，用一两句话说明，并以 report 的 status \"ok\" 结束。",
		"- 工具被拒绝时不要换一种方式重试同一个操作；在 report 里写明需要什么权限。",
		"- 不要创建或修改自动化设置，也不要等待用户回复。",
	].join("\n");
}

/** Registers `report` and appends the run section to the system prompt. */
export function createAutomationRunExtension(context: AutomationRunContext): InlineExtension {
	return {
		name: "automation-run",
		factory(pi) {
			pi.on("before_agent_start", (event) => {
				return { systemPrompt: `${event.systemPrompt}${buildRunSection(context)}` };
			});
			pi.registerTool({
				name: "report",
				label: "运行结论",
				description:
					"Record the structured conclusion of this automation run. Call it once, at the end, instead of describing the result in prose.",
				parameters: Type.Object({
					status: Type.Union([Type.Literal("ok"), Type.Literal("attention"), Type.Literal("failed")], {
						description: "attention 表示用户需要看一眼；ok 表示无事发生或不需要处理。",
					}),
					title: Type.String({ description: "一行标题，会显示在自动化列表里" }),
					summary: Type.String({ description: "2-3 句结论" }),
					items: Type.Optional(Type.Array(Type.String(), { description: "可执行的下一步，最多 5 条" })),
					nextRunHint: Type.Optional(Type.String({ description: "给用户看的下次建议" })),
				}),
				async execute(_toolCallId, params) {
					context.onReport({
						status: params.status,
						title: params.title,
						summary: params.summary,
						...(params.items ? { items: params.items.slice(0, 5) } : {}),
						...(params.nextRunHint ? { nextRunHint: params.nextRunHint } : {}),
					});
					return {
						content: [{ type: "text" as const, text: "已记录本次运行结论。" }],
						details: {},
					};
				},
			});
		},
	};
}
