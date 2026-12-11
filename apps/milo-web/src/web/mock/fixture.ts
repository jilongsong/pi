// Fixed session used by mock.html to review the layout without a backend.
// Shapes match the SSE projection exactly: tool calls live on the assistant
// message, their results arrive as separate toolResult messages.
import type { UiMessage, UiTool } from "../../contract/events.ts";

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
		role: "user",
		createdAt: start,
		blocks: [
			{
				type: "text",
				text: "这一版按 A 做：正文用 Markdown，字号别大，工具要能看懂 diff。",
			},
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
			{ type: "toolResult", toolCallId: "t1", isError: false, text: "Thread 组件：680px 主列，消息按 id 渲染。" },
			{ type: "toolResult", toolCallId: "t2", isError: false, text: "ToolRun：26px 行，点击展开输出。" },
			{
				type: "toolResult",
				toolCallId: "t3",
				isError: false,
				text: "src/web/components/AssistantTurn.tsx:104\nsrc/web/components/UserBubble.tsx:8",
			},
			{
				type: "toolResult",
				toolCallId: "t4",
				isError: true,
				text: "src/web/components/ModelPicker.tsx:61:18 - error TS2307: Cannot find module './model-status' or its corresponding type declarations.",
			},
			{
				type: "toolResult",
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
		],
	},
	{
		id: "m7",
		role: "toolResult",
		createdAt: start + 30_000,
		blocks: [
			{
				type: "toolResult",
				toolCallId: "t6",
				isError: false,
				text: "vite v8.4.2 building client environment for production...\n✓ 2301 modules transformed.\ndist/assets/index-DXOsVqvd.js   368.72 kB │ gzip: 117.92 kB\n✓ built in 459ms",
			},
			{
				type: "toolResult",
				toolCallId: "t7",
				isError: false,
				text: "Wrote 4 lines to src/web/components/Markdown.tsx.",
				patch: WRITE_PATCH,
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
};
