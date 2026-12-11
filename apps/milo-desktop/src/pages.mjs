// The pre-start page and the failure page. Both are data: URLs, so they render
// before any local server exists (a normal loadURL would show a blank window).
const SPINNER = `
	<div class="spinner" aria-hidden="true"></div>
`;

export function getLoadingPage({ dark, workspace }) {
	const colors = palette(dark);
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
			font: 14px/1.6 "Segoe UI", system-ui, sans-serif;
			-webkit-user-select: none;
		}
		main { display: grid; justify-items: center; gap: 18px; padding: 32px; text-align: center; }
		.wordmark { font-size: 24px; font-weight: 650; letter-spacing: -0.02em; }
		.hint { color: ${colors.muted}; }
		.path {
			max-width: 620px;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
			color: ${colors.muted};
			font-size: 12px;
		}
		.spinner {
			width: 22px;
			height: 22px;
			border-radius: 50%;
			border: 2px solid ${colors.track};
			border-top-color: ${colors.accent};
			animation: spin 0.9s linear infinite;
		}
		@keyframes spin { to { transform: rotate(360deg); } }
	</style>
</head>
<body>
	<main>
		<div class="wordmark">Milo</div>
		${SPINNER}
		<div class="hint">正在启动本地服务…</div>
		<div class="path">${escapeHtml(workspace)}</div>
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
			font: 14px/1.7 "Segoe UI", system-ui, sans-serif;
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
				background: "#0c0c0d",
				foreground: "#f5f5f7",
				muted: "#8e8e93",
				surface: "#141416",
				border: "rgb(255 255 255 / 0.12)",
				track: "rgb(255 255 255 / 0.16)",
				accent: "#4a9eff",
			}
		: {
				background: "#f7f7f7",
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
