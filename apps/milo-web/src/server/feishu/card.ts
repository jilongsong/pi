// Feishu card JSON, built as plain objects.
//
// One card carries the whole answer: it starts as "thinking", grows with the
// stream, and ends in a terminal state. Cards are the only Feishu message type
// that can be edited after sending, which is what makes streaming possible
// without a new message per token.

/** Feishu truncates large cards; the answer is cut with a marker instead. */
const MAX_TEXT = 6_000;
/** An approval card shows this much of the tool arguments, then says it cut them. */
const MAX_ARGS = 1_200;

export type CardPhase = "thinking" | "answering" | "done" | "error" | "stopped";

export type CardState = {
	phase: CardPhase;
	/** Answer text; only the beginning is kept while streaming. */
	text: string;
	/** One line under the divider: model, elapsed time, or the failure. */
	footer?: string;
};

const HEADER: Record<CardPhase, { template: string; title: string }> = {
	thinking: { template: "blue", title: "Milo · 正在处理" },
	answering: { template: "blue", title: "Milo" },
	done: { template: "green", title: "Milo" },
	error: { template: "red", title: "Milo · 出错" },
	stopped: { template: "grey", title: "Milo · 已停止" },
};

/** Keeps the head and the tail: a streamed answer is read at both ends. */
export function clipText(text: string, limit = MAX_TEXT): string {
	if (text.length <= limit) return text;
	const head = Math.floor(limit * 0.6);
	const tail = limit - head;
	return `${text.slice(0, head)}\n\n…（已省略 ${text.length - limit} 字）…\n\n${text.slice(-tail)}`;
}

/** The card shown while and after the agent answers. */
export function streamingCard(state: CardState): Record<string, unknown> {
	const header = HEADER[state.phase];
	const elements: Record<string, unknown>[] = [];
	if (state.text.length > 0) {
		elements.push({ tag: "markdown", content: clipText(state.text) });
	} else {
		elements.push({ tag: "markdown", content: state.phase === "thinking" ? "正在读取上下文…" : "（无输出）" });
	}
	if (state.footer) {
		elements.push({ tag: "hr" });
		elements.push({ tag: "note", elements: [{ tag: "plain_text", content: state.footer }] });
	}
	return {
		// `update_multi` is what allows the message to be patched later; without it
		// Feishu accepts the card and then refuses every edit.
		config: { update_multi: true, wide_screen_mode: true },
		header: {
			template: header.template,
			title: { tag: "plain_text", content: header.title },
		},
		elements,
	};
}

export type ApprovalCardInput = {
	approvalId: string;
	sessionId: string;
	toolName: string;
	args: unknown;
	/** What the tool would do, when the connector knows a shorter description. */
	context?: string;
};

/** One approval request, with the four answers Milo's own dialog offers. */
export function approvalCard(input: ApprovalCardInput): Record<string, unknown> {
	const raw = (() => {
		try {
			return JSON.stringify(input.args ?? {}, null, 2);
		} catch {
			return String(input.args);
		}
	})();
	const args = raw.length > MAX_ARGS ? `${raw.slice(0, MAX_ARGS)}\n…（已截断）` : raw;
	const elements: Record<string, unknown>[] = [
		{ tag: "markdown", content: `**工具**\n\`${input.toolName}\`${input.context ? `\n${input.context}` : ""}` },
		{ tag: "markdown", content: `**参数**\n\`\`\`json\n${args}\n\`\`\`` },
		{
			tag: "action",
			actions: [
				button("允许一次", "primary", input, "once"),
				button("本会话允许", "default", input, "session"),
				button("总是允许", "default", input, "always"),
				button("拒绝", "danger", input, "deny"),
			],
		},
		{ tag: "note", elements: [{ tag: "plain_text", content: "5 分钟内未选择则按拒绝处理；页面上的弹窗与这里任一侧作答都生效。" }] },
	];
	return {
		config: { update_multi: true, wide_screen_mode: true },
		header: { template: "orange", title: { tag: "plain_text", content: "需要你确认" } },
		elements,
	};
}

function button(
	label: string,
	type: "primary" | "default" | "danger",
	input: ApprovalCardInput,
	decision: string,
): Record<string, unknown> {
	return {
		tag: "button",
		text: { tag: "plain_text", content: label },
		type,
		value: {
			kind: "milo_approval",
			approvalId: input.approvalId,
			sessionId: input.sessionId,
			decision,
		},
	};
}

/** The card that replaces an approval request once someone answered it. */
export function approvalResolvedCard(toolName: string, answer: string, by: string): Record<string, unknown> {
	return {
		config: { update_multi: true, wide_screen_mode: true },
		header: { template: answer === "拒绝" ? "red" : "green", title: { tag: "plain_text", content: `审批：${answer}` } },
		elements: [
			{ tag: "markdown", content: `\`${toolName}\` 由${by}处理。` },
		],
	};
}

/** Plain text card, used for command replies and when streaming is off. */
export function noticeCard(title: string, text: string, template = "blue"): Record<string, unknown> {
	return {
		config: { update_multi: true, wide_screen_mode: true },
		header: { template, title: { tag: "plain_text", content: title } },
		elements: [{ tag: "markdown", content: text }],
	};
}

/** `/help` and the message a new chat gets before its first question. */
export const HELP_TEXT = [
	"**命令**",
	"- `/new` 开一个新会话（旧会话保留在 Milo 里）",
	"- `/stop` 中止当前的回答",
	"- `/status` 这个群绑定的会话、模型和运行状态",
	"- `/help` 这张说明",
	"",
	"直接发消息就是提问；群里需要 @ 我。",
].join("\n");
