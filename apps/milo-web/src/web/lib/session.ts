// Derivations shared by the rail, the thread header and the mock harness.
// Nothing here talks to the server.
import type { UiMessage } from "../../contract/events.ts";
import { readableTitle } from "../../contract/session-title.ts";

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

/**
 * A session title for the rail and the header: path prefix stripped, one line.
 * The server already normalizes stored titles; this covers messages that arrived
 * after the list was read.
 */
export function sessionTitle(raw: string | null | undefined, fallback = "新会话"): string {
	return readableTitle(raw ?? "", fallback);
}

export function truncate(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Midnight of the day a timestamp falls in, in the browser's own time zone. */
function startOfDay(value: number): number {
	const date = new Date(value);
	date.setHours(0, 0, 0, 0);
	return date.getTime();
}

/**
 * Sidebar timestamp: relative for the last week, a short date before that.
 * "Yesterday" is counted by calendar day, not by 24-hour blocks: a message from
 * 23:50 yesterday is "昨天" at 00:10 today, not "0 小时前".
 */
export function formatRelativeTime(value: number, now = Date.now()): string {
	const diff = Math.max(0, now - value);
	const minute = 60_000;
	if (diff < minute) return "刚刚";
	if (diff < 60 * minute) return `${Math.floor(diff / minute)} 分钟前`;
	const dayDiff = Math.round((startOfDay(now) - startOfDay(value)) / 86_400_000);
	if (dayDiff === 0) return `${Math.floor(diff / (60 * minute))} 小时前`;
	if (dayDiff === 1) return "昨天";
	if (dayDiff < 7) return `${dayDiff} 天前`;
	const date = new Date(value);
	return `${date.getMonth() + 1}/${date.getDate()}`;
}
