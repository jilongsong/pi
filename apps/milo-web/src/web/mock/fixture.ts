// Fixed session used by mock.html to review the layout without a backend.
// Shapes match the SSE projection exactly: tool calls live on the assistant
// message, their results arrive as separate toolResult messages.
import type { UiArtifact } from "../../contract/artifacts.ts";
import type { UiMessage, UiTask, UiTool } from "../../contract/events.ts";

/** Flat colour bands: a stand-in for a pasted screenshot, small enough to keep in the fixture. */
const MOCK_IMAGE = "iVBORw0KGgoAAAANSUhEUgAAAKAAAABaCAIAAACwpMoFAAAAvUlEQVR42u3RMRHAIBAAQYSgIQoiiCp15FBHCWIoKCIgExR8/bMzp+C21PNS4ooFgAVYgAVYgAVYgAELsAALsAALsAADFmABFmABFmAB1g98tK7EAQYswAIswAIswAIMWIAFWIAFWIAFGLAAC7AAC7AAKwp8P0OJAwxYgAVYgAVYgAUYsAALsAALsAALMGABFmABFmABFmBt4LleJQ4wYAEWYAEWYAEWYMACLMACLMACLMCABViABViABVjBPm6A+fRqsUA/AAAAAElFTkSuQmCC";

const start = Date.now() - 600_000;

const EDIT_PATCH = [
	"@@ -56,7 +56,9 @@",
	" \tconst current = models.find((item) => item.provider === provider);",
	"-\tconst groups = groupByProvider(models);",
	"+\tconst groups = groupByProvider(models).filter(",
	"+\t\t([id]) => id === provider || status.get(id)?.configured,",
	"+\t);",
	' \tconst label = current?.name ?? "选择模型";',
].join("\n");

const WRITE_PATCH = [
	"@@ -0,0 +1,4 @@",
	"+\t// Renders assistant prose as Markdown.",
	"+\texport function Markdown({ text }: { text: string }) {",
	'+\t\treturn <div className="md" dangerouslySetInnerHTML={{ __html: text }} />;',
	"+\t}",
].join("\n");

const REPORT = [
	"## 三条改动",
	"",
	"1. 顶栏拿掉，模型与发送收进输入条",
	"2. 工具压成日志：一步一行，diff 内联",
	"3. **只留一种材质**，玻璃只给输入条",
	"",
	"| 区域 | 现在 | 改完 |",
	"| --- | --- | --- |",
	"| 顶栏 | 56px，三段信息 | 移除 |",
	"| 工具 | 每步一张卡 | 一行一步 |",
	"| 正文 | 15 / 24 | 14 / 22 |",
	"",
	"> 阴影和分割线只保留一处，其余靠间距。",
].join("\n");

const CLOSING = [
	"渲染层只需要认三件事：",
	"",
	"- `text` 走 Markdown，代码块、表格、引用都交给它",
	"- `thinking` 保持纯文本，默认折叠",
	"- `toolCall` 由同一份步骤数据渲染，失败与 diff 优先露出",
	"",
	"```ts",
	"const step: ToolStep = {",
	"\tname: block.name,",
	"\ttarget: describeArgs(block.args),",
	"\tpatch: result.patch ?? status.patch,",
	"};",
	"```",
].join("\n");

export const mockMessages: UiMessage[] = [
	{
		id: "m1",
		entryId: "e1",
		role: "user",
		createdAt: start,
		blocks: [
			{
				type: "text",
				text: "这一版按 A 做：正文用 Markdown，字号别大，工具要能看懂 diff。",
			},
			{ type: "image", image: { source: "inline", mimeType: "image/png", data: MOCK_IMAGE } },
		],
	},
	{
		id: "m2",
		role: "assistant",
		createdAt: start + 1000,
		blocks: [
			{
				type: "thinking",
				text: "顶栏把品牌、模型、目录塞在一条 56px 里，三个信息都低频；工具调用一张卡，六步就是一屏盒子。先量一下现有 token，再定字号和间距。",
			},
			{ type: "text", text: REPORT },
			{ type: "toolCall", id: "t1", name: "read", args: { path: "src/web/components/Thread.tsx" } },
			{ type: "toolCall", id: "t2", name: "read", args: { path: "src/web/components/ToolRun.tsx" } },
			{ type: "toolCall", id: "t3", name: "grep", args: { pattern: "text-[15px]", path: "src/web" } },
			{ type: "toolCall", id: "t4", name: "bash", args: { command: "npm run typecheck" } },
			{ type: "toolCall", id: "t5", name: "edit", args: { path: "src/web/components/ModelPicker.tsx" } },
		],
	},
	{
		id: "m3",
		role: "toolResult",
		createdAt: start + 4000,
		blocks: [
			{ type: "toolResult", images: [], toolCallId: "t1", isError: false, text: "Thread 组件：680px 主列，消息按 id 渲染。" },
			{ type: "toolResult", images: [], toolCallId: "t2", isError: false, text: "ToolRun：26px 行，点击展开输出。" },
			{
				type: "toolResult", images: [],
				toolCallId: "t3",
				isError: false,
				text: "src/web/components/AssistantTurn.tsx:104\nsrc/web/components/UserBubble.tsx:8",
			},
			{
				type: "toolResult", images: [],
				toolCallId: "t4",
				isError: true,
				text: "src/web/components/ModelPicker.tsx:61:18 - error TS2307: Cannot find module './model-status' or its corresponding type declarations.",
			},
			{
				type: "toolResult", images: [],
				toolCallId: "t5",
				isError: false,
				text: "Applied 1 edit to src/web/components/ModelPicker.tsx.",
				patch: EDIT_PATCH,
			},
		],
	},
	{
		id: "m4",
		role: "assistant",
		createdAt: start + 5000,
		blocks: [
			{
				type: "text",
				text: "构建挂在 `TS2307`：过滤逻辑引用的 `./model-status` 还没建文件。两个选择：补一个模块，或把过滤留在组件内——后者少一个文件，先按后者改。",
			},
		],
	},
	{
		id: "m5",
		entryId: "e5",
		role: "user",
		createdAt: start + 20_000,
		blocks: [{ type: "text", text: "顺手把失败展开的样子也做出来。" }],
	},
	{
		id: "m6",
		role: "assistant",
		createdAt: start + 21_000,
		blocks: [
			{
				type: "text",
				text: "失败行保留红点，但说明放在输出块上方；`build` 的退出码留在同一行右侧。",
			},
			{ type: "toolCall", id: "t6", name: "bash", args: { command: "npm run build" } },
			{ type: "toolCall", id: "t7", name: "write", args: { path: "src/web/components/Markdown.tsx" } },
			{ type: "toolCall", id: "t8", name: "preview_file", args: { path: "reports/能源流分析.md" } },
			{ type: "toolCall", id: "t9", name: "preview_file", args: { path: "reports/指标明细.csv" } },
			{ type: "toolCall", id: "t10", name: "preview_file", args: { path: "reports/验收记录.pdf" } },
			{ type: "toolCall", id: "t11", name: "preview_file", args: { path: "src/web/components/Attachments.tsx" } },
			{ type: "toolCall", id: "t12", name: "browser_screenshot", args: { tabId: 1 } },
		],
	},
	{
		id: "m7",
		role: "toolResult",
		createdAt: start + 30_000,
		blocks: [
			{
				type: "toolResult", images: [],
				toolCallId: "t6",
				isError: false,
				text: "vite v8.4.2 building client environment for production...\n✓ 2301 modules transformed.\ndist/assets/index-DXOsVqvd.js   368.72 kB │ gzip: 117.92 kB\n✓ built in 459ms",
			},
			{
				type: "toolResult", images: [],
				toolCallId: "t7",
				isError: false,
				text: "Wrote 4 lines to src/web/components/Markdown.tsx.",
				patch: WRITE_PATCH,
			},
			{
				type: "toolResult",
				toolCallId: "t12",
				isError: false,
				text: "Screenshot captured (1280×800).",
				images: [{ source: "inline", mimeType: "image/png", data: MOCK_IMAGE }],
			},
		],
	},
	{
		id: "m8",
		role: "assistant",
		createdAt: start + 31_000,
		blocks: [{ type: "text", text: CLOSING }],
	},
];

export const mockTools: Record<string, UiTool> = {
	t1: { toolCallId: "t1", toolName: "read", state: "ok", startedAt: start + 1500, durationMs: 12 },
	t2: { toolCallId: "t2", toolName: "read", state: "ok", startedAt: start + 1600, durationMs: 8 },
	t3: { toolCallId: "t3", toolName: "grep", state: "ok", startedAt: start + 1700, durationMs: 6 },
	t4: { toolCallId: "t4", toolName: "bash", state: "error", startedAt: start + 2000, durationMs: 3400 },
	t5: { toolCallId: "t5", toolName: "edit", state: "ok", startedAt: start + 3000, durationMs: 140, patch: EDIT_PATCH },
	t6: { toolCallId: "t6", toolName: "bash", state: "ok", startedAt: start + 22_000, durationMs: 7900 },
	t7: { toolCallId: "t7", toolName: "write", state: "ok", startedAt: start + 23_000, durationMs: 30, patch: WRITE_PATCH },
	t8: { toolCallId: "t8", toolName: "preview_file", state: "ok", startedAt: start + 24_000, durationMs: 6 },
	t9: { toolCallId: "t9", toolName: "preview_file", state: "ok", startedAt: start + 24_100, durationMs: 5 },
	t10: { toolCallId: "t10", toolName: "preview_file", state: "ok", startedAt: start + 24_200, durationMs: 7 },
	t11: { toolCallId: "t11", toolName: "preview_file", state: "ok", startedAt: start + 24_300, durationMs: 4 },
	t12: { toolCallId: "t12", toolName: "browser_screenshot", state: "ok", startedAt: start + 24_400, durationMs: 320 },
};

/**
 * Documents a turn registered. Markdown and csv point at files this page's own
 * dev server serves (`design/mock/`), so the panel renders real content with no
 * backend; the pdf keeps a workspace path to show the not-served-offline state.
 */
const mockUrl = (name: string): string => `${window.location.origin}/design/mock/${name}`;
export const mockArtifacts: Record<string, UiArtifact> = {
	t8: {
		toolCallId: "t8",
		title: "能源流分析.md",
		kind: "markdown",
		mime: "text/markdown; charset=utf-8",
		size: 12_288,
		file: { scope: "external", url: mockUrl("analysis.md") },
	},
	t9: {
		toolCallId: "t9",
		title: "指标明细.csv",
		kind: "table",
		mime: "text/csv; charset=utf-8",
		size: 49_152,
		file: { scope: "external", url: mockUrl("rows.csv") },
	},
	t10: {
		toolCallId: "t10",
		title: "验收记录.pdf",
		kind: "pdf",
		mime: "application/pdf",
		size: 839_680,
		file: { scope: "workspace", path: "reports/验收记录.pdf" },
	},
	t11: {
		toolCallId: "t11",
		title: "Attachments.tsx",
		kind: "code",
		mime: "text/plain; charset=utf-8",
		size: 6_144,
		file: { scope: "external", url: mockUrl("sample-code.txt") },
	},
};

/** The task strip's fixture: one plan, halfway through, with one proof recorded. */
export const mockTask: UiTask = {
	id: "T1",
	title: "移植 pi-tasks",
	objective: "把五个任务工具接进 milo-web，先跑通服务端，再接页面",
	status: "active",
	progress: 26,
	currentStep: "写 reducer.ts 闸门",
	nextAction: "写 reducer.ts 闸门",
	steps: [
		{
			id: "T1-S1",
			text: "写 model.ts 状态与事件",
			status: "done",
			expectedOutput: "一份可回放的状态",
			evidenceCount: 1,
		},
		{
			id: "T1-S2",
			text: "写 reducer.ts 闸门",
			status: "active",
			expectedOutput: "没有证据的步骤不能关闭",
			evidenceCount: 0,
		},
		{
			id: "T1-S3",
			text: "五个工具接进宿主",
			status: "pending",
			expectedOutput: "工具在会话里可调用",
			evidenceCount: 0,
		},
		{
			id: "T1-S4",
			text: "跑通一次真实修改",
			status: "pending",
			expectedOutput: "证据链完整的一次任务",
			evidenceCount: 0,
		},
		{
			id: "T1-S5",
			text: "接页面面板",
			status: "pending",
			expectedOutput: "页面上能看见步骤与证据",
			evidenceCount: 0,
		},
	],
	criteria: [
		{ id: "T1-AC1", text: "计划能建立", status: "satisfied" },
		{ id: "T1-AC2", text: "证据能记录", status: "pending" },
		{ id: "T1-AC3", text: "没有证据不能关闭步骤", status: "pending" },
	],
	evidence: [
		{
			id: "T1-E1",
			type: "test",
			level: "unit_test",
			summary: "node --test 通过：7/7",
			passed: true,
		},
	],
	blockers: [],
	warnings: [],
};
