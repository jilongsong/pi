// desktop.json in userData: workspace and the last window bounds. Reads never
// throw; a corrupt file falls back to defaults instead of blocking startup.
import fs from "node:fs";
import path from "node:path";

export function readPreferences(file) {
	try {
		const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
		return parsed !== null && typeof parsed === "object" ? parsed : {};
	} catch {
		return {};
	}
}

/** Write through a temp file so a crash mid-write cannot truncate the store. */
export function writePreferences(file, value) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const temp = `${file}.tmp`;
	fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
	fs.renameSync(temp, file);
}

export function isDirectory(target) {
	try {
		return fs.statSync(target).isDirectory();
	} catch {
		return false;
	}
}
