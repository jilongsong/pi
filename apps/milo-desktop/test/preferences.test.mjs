import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { isDirectory, readPreferences, writePreferences } from "../src/preferences.mjs";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-desktop-prefs-"));

after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

describe("preferences", () => {
	it("returns an empty object when the file is missing", () => {
		assert.deepEqual(readPreferences(path.join(tempDir, "missing.json")), {});
	});

	it("returns an empty object when the file is corrupt", () => {
		const file = path.join(tempDir, "corrupt.json");
		fs.writeFileSync(file, "{not json");
		assert.deepEqual(readPreferences(file), {});
	});

	it("round-trips a value and leaves no temp file", () => {
		const file = path.join(tempDir, "nested", "desktop.json");
		writePreferences(file, { workspace: "D:\\work", windowBounds: { width: 1200, height: 800 } });
		assert.deepEqual(readPreferences(file), {
			workspace: "D:\\work",
			windowBounds: { width: 1200, height: 800 },
		});
		assert.equal(fs.existsSync(`${file}.tmp`), false);
	});

	it("detects directories and rejects files", () => {
		const file = path.join(tempDir, "file.txt");
		fs.writeFileSync(file, "x");
		assert.equal(isDirectory(tempDir), true);
		assert.equal(isDirectory(file), false);
		assert.equal(isDirectory(path.join(tempDir, "nope")), false);
	});
});
