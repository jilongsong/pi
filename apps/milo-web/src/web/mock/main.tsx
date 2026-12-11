// Entry for mock.html: seeds the store and renders the real layout, no server.
// #dark forces the dark theme, #empty renders the empty state, #stream replays
// the last answer in bursts so the smoothed streaming renderer can be reviewed.
import { createRoot } from "react-dom/client";
import "../styles.css";
import { Workspace } from "../components/Workspace.tsx";
import { useStore } from "../store.ts";
import { mockMessages, mockTools } from "./fixture.ts";

const hash = window.location.hash;
if (hash.includes("dark")) document.documentElement.classList.add("dark");

const cwd = "F:\\workspace\\pi\\apps\\milo-web";
const now = Date.now();

const streamMode = hash.includes("stream");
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

useStore.setState({
	messages: hash.includes("empty") ? [] : streamMode ? streamSeed : mockMessages,
	tools: mockTools,
	cwd,
	model: "claude-sonnet-4-5",
	modelProvider: "anthropic",
	isStreaming: streamMode,
	connection: "open",
	sessionId: "mock-current",
	sessionName: "更安静的 agent 界面",
	sessions: [
		{
			id: "mock-current",
			title: "更安静的 agent 界面",
			cwd,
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
			messageCount: 6,
			createdAt: now - 500_000_000,
			updatedAt: now - 432_000_000,
			running: false,
			persisted: true,
		},
	],
	thinkingLevel: "medium",
	availableThinkingLevels: ["off", "low", "medium", "high"],
	providers: [{ id: "anthropic", configured: true, modelCount: 1 }],
	models: [
		{
			provider: "anthropic",
			id: "claude-sonnet-4-5",
			name: "Claude Sonnet 4.5",
			reasoning: true,
			contextWindow: 200_000,
			maxTokens: 8192,
			available: true,
		},
	],
});

createRoot(document.getElementById("root") as HTMLElement).render(<Workspace />);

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
