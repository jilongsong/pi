// The pre-start page and the failure page. Both are data: URLs, so they render
// before any local server exists (a normal loadURL would show a blank window).
// The loading page carries the app's own bot, animated, and no paths: it is the
// first thing the user sees, not a diagnostic screen.

/** The bot mark, inlined so the splash needs no asset host. */
const BOT = `
	<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
		<defs>
			<mask id="eyes" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
				<rect width="24" height="24" fill="black" />
				<circle cx="12" cy="13" r="9" fill="white" />
				<rect class="eye" x="8.2" y="10.8" width="2.6" height="5.2" rx="1.3" fill="black" />
				<rect class="eye" x="13.2" y="10.8" width="2.6" height="5.2" rx="1.3" fill="black" />
			</mask>
		</defs>
		<path d="M1.76 10.26a10.6 10.6 0 0 1 20.48 0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
		<rect x="0.8" y="9.4" width="3.4" height="6.8" rx="1.7" />
		<rect x="19.8" y="9.4" width="3.4" height="6.8" rx="1.7" />
		<rect width="24" height="24" mask="url(#eyes)" />
	</svg>
`;

const LOADING_HINTS = ["正在醒来…", "摊开工具…", "翻一翻你的工作区…", "把桌面收拾干净…"];

export function getLoadingPage({ dark }) {
	const colors = palette(dark);
	const hints = LOADING_HINTS.map((line) => `<span>${escapeHtml(line)}</span>`).join("");
	return toDataUrl(`<!doctype html>
<html lang="zh-CN">
<head>
	<meta charset="utf-8" />
	<title>Milo</title>
	<style>
		:root { color-scheme: ${dark ? "dark" : "light"}; }
		html, body { height: 100%; }
		body {
			margin: 0;
			display: grid;
			place-items: center;
			background: ${colors.background};
			color: ${colors.foreground};
			font: 14px/1.6 "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
			-webkit-user-select: none;
			-webkit-app-region: drag;
		}
		main { display: grid; justify-items: center; gap: 14px; padding: 32px; text-align: center; }
		.bot {
			width: 84px;
			height: 84px;
			color: ${colors.foreground};
			animation: bob 3.4s ease-in-out infinite;
		}
		.bot .eye {
			transform-box: fill-box;
			transform-origin: center;
			animation: blink 5.4s ease-in-out infinite;
		}
		.wordmark { font-size: 22px; font-weight: 650; letter-spacing: -0.02em; margin-top: 2px; }
		.hints { position: relative; height: 20px; width: 220px; color: ${colors.muted}; font-size: 13px; }
		.hints span {
			position: absolute;
			inset: 0;
			opacity: 0;
			animation: hint 8s ease-in-out infinite;
		}
		.hints span:nth-child(2) { animation-delay: 2s; }
		.hints span:nth-child(3) { animation-delay: 4s; }
		.hints span:nth-child(4) { animation-delay: 6s; }
		.track { width: 148px; height: 2px; border-radius: 2px; background: ${colors.track}; overflow: hidden; margin-top: 2px; }
		.track span {
			display: block;
			width: 38%;
			height: 100%;
			border-radius: 2px;
			background: ${colors.accent};
			animation: slide 1.7s ease-in-out infinite;
		}
		@keyframes bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
		@keyframes blink { 0%, 92%, 100% { transform: scaleY(1); } 95%, 97% { transform: scaleY(0.1); } }
		/* The first hint is visible immediately: an empty splash reads as a hang. */
		@keyframes hint {
			0%, 20% { opacity: 1; transform: none; }
			24%, 100% { opacity: 0; transform: translateY(-5px); }
		}
		@keyframes slide { from { transform: translateX(-110%); } to { transform: translateX(300%); } }
		@media (prefers-reduced-motion: reduce) {
			.bot, .bot .eye, .hints span, .track span { animation: none; }
			.hints span:first-child { opacity: 1; }
		}
	</style>
</head>
<body>
	<main>
		<div class="bot">${BOT}</div>
		<div class="wordmark">Milo</div>
		<div class="hints">${hints}</div>
		<div class="track"><span></span></div>
	</main>
</body>
</html>`);
}

export function getFailurePage({ dark, message, logFile, workspace, output }) {
	const colors = palette(dark);
	const detail = output ? `<pre>${escapeHtml(output)}</pre>` : "";
	return toDataUrl(`<!doctype html>
<html lang="zh-CN">
<head>
	<meta charset="utf-8" />
	<title>Milo</title>
	<style>
		:root { color-scheme: ${dark ? "dark" : "light"}; }
		body {
			margin: 0;
			min-height: 100vh;
			display: grid;
			place-items: center;
			background: ${colors.background};
			color: ${colors.foreground};
			font: 14px/1.7 "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
			-webkit-app-region: drag;
		}
		main { max-width: 760px; padding: 40px; }
		h1 { margin: 0 0 12px; font-size: 20px; }
		p { margin: 0 0 12px; color: ${colors.muted}; }
		code, pre { font-family: "Cascadia Mono", Consolas, monospace; font-size: 12px; }
		pre {
			max-height: 240px;
			overflow: auto;
			padding: 12px;
			border-radius: 8px;
			border: 1px solid ${colors.border};
			background: ${colors.surface};
			white-space: pre-wrap;
			word-break: break-all;
		}
		.path { color: ${colors.muted}; word-break: break-all; }
	</style>
</head>
<body>
	<main>
		<h1>本地服务没有启动</h1>
		<p>${escapeHtml(message)}</p>
		<p class="path">工作区：${escapeHtml(workspace)}</p>
		<p class="path">日志：${escapeHtml(logFile)}</p>
		${detail}
		<p>菜单「文件 → 打开日志文件」可以直接定位到日志目录。</p>
	</main>
</body>
</html>`);
}

function palette(dark) {
	return dark
		? {
				// Same tokens as the app's dark theme, so the splash does not flash a
				// different shade before the page paints.
				background: "#0b0b0d",
				foreground: "#f5f5f7",
				muted: "#98989d",
				surface: "#131315",
				border: "rgb(255 255 255 / 0.12)",
				track: "rgb(255 255 255 / 0.16)",
				accent: "#0a84ff",
			}
		: {
				background: "#e8e8ea",
				foreground: "#1d1d1f",
				muted: "#6e6e73",
				surface: "#ffffff",
				border: "rgb(0 0 0 / 0.08)",
				track: "rgb(0 0 0 / 0.1)",
				accent: "#0071e3",
			};
}

function escapeHtml(value) {
	return String(value ?? "").replace(/[&<>"']/g, (character) => {
		switch (character) {
			case "&":
				return "&amp;";
			case "<":
				return "&lt;";
			case ">":
				return "&gt;";
			case '"':
				return "&quot;";
			default:
				return "&#39;";
		}
	});
}

function toDataUrl(html) {
	return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
