// Entry for mock.html: seeds the store and renders the real layout, no server.
// #dark forces the dark theme, #empty renders the empty state, #stream replays
// the last answer in bursts so the smoothed streaming renderer can be reviewed.
// #live freezes mid-answer (breathing caret), #thinking freezes on reasoning
// (shimmer line), #running stops inside a tool call (live row and output); the
// last three keep isStreaming true so the motion can be inspected.
import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/spline-sans-mono";
import { createRoot } from "react-dom/client";
import "../styles.css";
import type { UiTool } from "../../contract/events.ts";
import { Workspace } from "../components/Workspace.tsx";
import { useStore } from "../store.ts";
import { mockArtifacts, mockMessages, mockTask, mockTools } from "./fixture.ts";

const hash = window.location.hash;
if (hash.includes("dark")) document.documentElement.classList.add("dark");

const cwd = "F:\\workspace\\pi\\apps\\milo-web";
const now = Date.now();

const streamMode = hash.includes("stream");
const liveMode = hash.includes("live");
const thinkingMode = hash.includes("thinking");
const runningMode = hash.includes("running");
const STREAM_ID = "m8";
const streamTarget =
	mockMessages
		.find((message) => message.id === STREAM_ID)
		?.blocks.find((block) => block.type === "text")?.text ?? "";
// The fixture timestamps are minutes old; a live run should read as seconds.
const streamTimes: Record<string, number> = {
	m5: now - 4000,
	m6: now - 3400,
	m7: now - 2800,
	m8: now - 2200,
};
const streamSeed = mockMessages.map((message) => {
	const base = { ...message, createdAt: streamTimes[message.id] ?? message.createdAt };
	return message.id === STREAM_ID
		? {
				...base,
				blocks: base.blocks.map((block) =>
					block.type === "text" ? { ...block, text: "" } : block,
				),
			}
		: base;
});

// #live: the answer stops partway through, so the caret sits on real prose.
const liveSeed = mockMessages.map((message) =>
	message.id === STREAM_ID
		? {
				...message,
				createdAt: now - 1800,
				blocks: message.blocks.map((block) =>
					block.type === "text"
						? { ...block, text: block.text.slice(0, Math.floor(block.text.length * 0.45)) }
						: block,
				),
			}
		: message,
);

// #thinking: the last turn is still reasoning; the thinking entry renders live.
const thinkingSeed = mockMessages.map((message) =>
	message.id === STREAM_ID
		? {
				...message,
				createdAt: now - 1800,
				blocks: [
					{
						type: "thinking" as const,
						text: "顶栏已经安静下来，接下来要确认工具日志在深色下的对比度，再把思考的入口写成一个会呼吸的提示，而不是三个跳动的点。回看刚才那一版，问题出在选择器作用在每一个段落上，而不是最后一段，所以每段都挂了一个光标；把它整个拿掉之后，行尾干净了不少。",
					},
				],
			}
		: message,
);

// #running: the last turn is mid tool call, so live rows and output can be seen.
const runningSeed = [
	...mockMessages.filter((message) => message.id === "m5").map((message) => ({ ...message, createdAt: now - 5000 })),
	...mockMessages.filter((message) => message.id === "m6").map((message) => ({ ...message, createdAt: now - 3200 })),
	{
		id: "m7",
		role: "toolResult" as const,
		createdAt: now - 900,
		blocks: [
			{ type: "toolResult" as const, images: [], toolCallId: "t7", isError: false, text: "Wrote 4 lines to src/web/components/Markdown.tsx." },
		],
	},
];
const runningTools: Record<string, UiTool> = {
	t6: {
		toolCallId: "t6",
		toolName: "bash",
		state: "running",
		startedAt: now - 2600,
		output: "vite v8.4.2 building client environment for production...\ntransforming (1245) src/web/components/ToolRun.tsx",
	},
};
// #running#cycle hands the run to the next step every 1.8s, so the ticker can be
// watched instead of guessed.
const runningToolsNext: Record<string, UiTool> = {
	...runningTools,
	t6: { toolCallId: "t6", toolName: "bash", state: "ok", startedAt: now - 4400, durationMs: 1800 },
	t7: {
		toolCallId: "t7",
		toolName: "write",
		state: "running",
		startedAt: now - 400,
		output: "Wrote 4 lines to src/web/components/Markdown.tsx.",
	},
};

useStore.setState({
	messages: hash.includes("empty")
		? []
		: streamMode
			? streamSeed
			: liveMode
				? liveSeed
				: thinkingMode
					? thinkingSeed
					: runningMode
						? runningSeed
						: mockMessages,
	tools: runningMode ? runningTools : mockTools,
	artifacts: hash.includes("empty") ? {} : mockArtifacts,
	previewId: hash.includes("preview") ? "t8" : null,
	task: hash.includes("empty") ? null : mockTask,
	cwd,
	model: "claude-sonnet-4-5",
	modelProvider: "anthropic",
	isStreaming: streamMode || liveMode || thinkingMode || runningMode,
	connection: "open",
	sessionId: "mock-current",
	sessionName: "更安静的 agent 界面",
	sessions: [
		{
			id: "mock-current",
			title: "更安静的 agent 界面",
			cwd,
			projectPath: cwd,
			messageCount: 8,
			createdAt: now - 600_000,
			updatedAt: now,
			running: false,
			persisted: true,
		},
		{
			id: "mock-running",
			title: "巡检报告生成中",
			cwd,
			projectPath: cwd,
			messageCount: 4,
			createdAt: now - 900_000,
			updatedAt: now - 720_000,
			running: true,
			persisted: true,
		},
		{
			id: "mock-earlier",
			title: "会话列表与模型配置",
			cwd,
			projectPath: cwd,
			messageCount: 3,
			createdAt: now - 86_400_000,
			updatedAt: now - 3_600_000,
			running: false,
			persisted: true,
		},
		{
			id: "mock-yesterday",
			title: "桌面端打包方案",
			cwd,
			projectPath: cwd,
			messageCount: 12,
			createdAt: now - 180_000_000,
			updatedAt: now - 108_000_000,
			running: false,
			persisted: true,
		},
		{
			id: "mock-week",
			title: "工具审批接入设计",
			cwd,
			projectPath: cwd,
			messageCount: 6,
			createdAt: now - 500_000_000,
			updatedAt: now - 432_000_000,
			running: false,
			persisted: true,
		},
	],
	thinkingLevel: "medium",
	availableThinkingLevels: ["off", "low", "medium", "high"],
	providers: [{ id: "anthropic", configured: true, custom: false, modelCount: 1 }],
	models: [
		{
			provider: "anthropic",
			id: "claude-sonnet-4-5",
			name: "Claude Sonnet 4.5",
			reasoning: true,
			contextWindow: 200_000,
			maxTokens: 8192,
			images: true,
			available: true,
		},
	],
});

createRoot(document.getElementById("root") as HTMLElement).render(<Workspace />);

if (runningMode && hash.includes("cycle")) {
	let flip = false;
	window.setInterval(() => {
		flip = !flip;
		useStore.setState({ tools: flip ? runningToolsNext : runningTools });
	}, 1800);
}

if (streamMode) {
	let shown = "";
	const timer = window.setInterval(() => {
		if (shown.length >= streamTarget.length) {
			window.clearInterval(timer);
			window.setTimeout(() => useStore.setState({ isStreaming: false }), 900);
			return;
		}
		shown = streamTarget.slice(0, Math.min(streamTarget.length, shown.length + 18 + Math.floor(Math.random() * 28)));
		useStore.setState({
			messages: streamSeed.map((message) =>
				message.id === STREAM_ID
					? {
							...message,
							blocks: message.blocks.map((block) =>
								block.type === "text" ? { ...block, text: shown } : block,
							),
						}
					: message,
			),
		});
	}, 170);
}
