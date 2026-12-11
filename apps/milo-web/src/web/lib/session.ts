// Derivations shared by the rail, the thread header and the mock harness.
// Nothing here talks to the server.
import type { UiMessage } from "../../contract/events.ts";

/** First non-empty user text, the only sensible session title we have. */
export function firstUserText(messages: UiMessage[]): string | null {
	for (const message of messages) {
		if (message.role !== "user") continue;
		const text = message.blocks
			.map((block) => (block.type === "text" ? block.text : ""))
			.join("")
			.trim();
		if (text.length > 0) return text;
	}
	return null;
}

/** Path split that accepts both separators, since the cwd comes from the server. */
export function pathParts(path: string): string[] {
	return path.split(/[\\/]/).filter(Boolean);
}

export function baseName(path: string): string {
	const parts = pathParts(path);
	return parts.length > 0 ? (parts[parts.length - 1] ?? path) : path;
}

export function truncate(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Sidebar timestamp: relative for the last week, a short date before that. */
export function formatRelativeTime(value: number, now = Date.now()): string {
	const diff = Math.max(0, now - value);
	const minute = 60_000;
	if (diff < minute) return "刚刚";
	if (diff < 60 * minute) return `${Math.floor(diff / minute)} 分钟前`;
	if (diff < 24 * 60 * minute) return `${Math.floor(diff / (60 * minute))} 小时前`;
	if (diff < 7 * 24 * 60 * minute) return `${Math.floor(diff / (24 * 60 * minute))} 天前`;
	const date = new Date(value);
	return `${date.getMonth() + 1}/${date.getDate()}`;
}
