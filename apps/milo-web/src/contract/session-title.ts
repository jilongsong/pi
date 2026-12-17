// One derivation of a session's display title, shared by the server (rail rows,
// snapshot name) and the page (header, empty session).
//
// The kernel names a session after its first user message. A message that opens
// by naming the directory ("F:\work\app 分析下这个项目") therefore produced rail
// rows that read as locations: every row started with the same path and the task
// was cut off. Stripping that prefix keeps the title about the work.
import { z } from "zod";

/** Long enough for a full sentence, short enough for a tooltip and an export name. */
const MAX_TITLE = 120;

/** A leading drive letter, UNC path, absolute path, relative path, or `~`. */
const LEADING_PATH = /^(?:[a-z]:[\\/]|\\\\|\/|\.{1,2}[\\/]|~[\\/])[^\s"'`]*/i;

/** Separators a person types after naming a directory: `path, do this` / `path - do this`. */
const LEADING_SEPARATORS = /^[\s\-–—:：,，、;；]+/;

export const sessionTitleSchema = z.string();

function lastSegment(path: string): string {
	const parts = path.split(/[\\/]/).filter((part) => part.length > 0);
	return parts[parts.length - 1] ?? "";
}

/**
 * The title a person should see: one line, no leading path, never empty.
 * `fallback` is what a session with no usable name shows (usually "新会话").
 */
export function readableTitle(raw: string, fallback: string): string {
	const collapsed = raw.replace(/\s+/g, " ").trim();
	if (collapsed.length === 0) return fallback;
	const path = LEADING_PATH.exec(collapsed)?.[0] ?? "";
	const stripped = collapsed.slice(path.length).replace(LEADING_SEPARATORS, "").trim();
	// A message that was only a path still names the project it was about.
	if (stripped.length === 0) {
		const segment = path.length > 0 ? lastSegment(path) : "";
		return segment.length > 0 ? segment : fallback;
	}
	return stripped.length > MAX_TITLE ? `${stripped.slice(0, MAX_TITLE)}…` : stripped;
}
