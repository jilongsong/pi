// Artifact helpers: which renderer a file maps to, which files a session may
// serve, and how a tool result's details become a page artifact.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { artifactFromDetails, kindOf, mimeOf, resolveWorkspaceFile } from "./artifacts.ts";

describe("kind by extension", () => {
	it("maps the renderers the panel implements", () => {
		assert.equal(kindOf("reports/能源流分析.md"), "markdown");
		assert.equal(kindOf("data/指标明细.csv"), "table");
		assert.equal(kindOf("chart.PNG"), "image");
		assert.equal(kindOf("records.jsonl"), "json");
		assert.equal(kindOf("验收记录.pdf"), "pdf");
		assert.equal(kindOf("site/index.html"), "html");
		assert.equal(kindOf("合同.docx"), "office");
		assert.equal(kindOf("notes.txt"), "text");
		assert.equal(kindOf("mystery.bin"), "unknown");
	});

	it("serves text kinds as utf-8 and binaries with their own type", () => {
		assert.equal(mimeOf("a.md"), "text/markdown; charset=utf-8");
		assert.equal(mimeOf("a.pdf"), "application/pdf");
		assert.equal(mimeOf("a.unknown-ext"), "application/octet-stream");
	});
});

describe("workspace confinement", () => {
	const root = mkdtempSync(join(tmpdir(), "milo-artifacts-"));
	process.on("exit", () => rmSync(root, { recursive: true, force: true }));
	mkdirSync(join(root, "reports"), { recursive: true });
	writeFileSync(join(root, "reports", "a.md"), "# 报告\n");
	writeFileSync(join(root, "outside.txt"), "secret");

	it("resolves a relative path inside the cwd and reports its size", () => {
		const resolved = resolveWorkspaceFile(root, "reports/a.md");
		assert.equal(resolved.ok, true);
		if (!resolved.ok) return;
		assert.equal(resolved.relativePath, "reports/a.md");
		assert.equal(resolved.size, Buffer.byteLength("# 报告\n"));
	});

	it("refuses a file outside the cwd", () => {
		const resolved = resolveWorkspaceFile(join(root, "reports"), "../outside.txt");
		assert.equal(resolved.ok, false);
		if (resolved.ok) return;
		assert.match(resolved.message, /只能预览工作区里的文件/);
	});

	it("refuses an absolute path outside the cwd", () => {
		const resolved = resolveWorkspaceFile(root, join(root, "..", "somewhere-else.txt"));
		assert.equal(resolved.ok, false);
	});

	it("refuses a symlink that leaves the cwd", () => {
		const link = join(root, "reports", "escape.txt");
		try {
			symlinkSync(join(root, "outside.txt"), link);
		} catch {
			return; // Windows without developer mode cannot create symlinks.
		}
		const resolved = resolveWorkspaceFile(join(root, "reports"), "escape.txt");
		assert.equal(resolved.ok, false);
	});

	it("refuses a directory", () => {
		const resolved = resolveWorkspaceFile(join(root, "reports"), ".");
		assert.equal(resolved.ok, false);
		if (resolved.ok) return;
		assert.match(resolved.message, /目录/);
	});

	it("reports a missing file instead of throwing", () => {
		const resolved = resolveWorkspaceFile(root, "nope.md");
		assert.equal(resolved.ok, false);
		if (resolved.ok) return;
		assert.match(resolved.message, /找不到文件/);
	});
});

describe("tool details to page artifact", () => {
	const payload = {
		title: "能源流分析.md",
		kind: "markdown",
		mime: "text/markdown; charset=utf-8",
		size: 2048,
		file: { scope: "workspace", path: "reports/能源流分析.md" },
	};

	it("adds the tool call id the page keys on", () => {
		const artifact = artifactFromDetails({ artifact: payload }, "call-1");
		assert.deepEqual(artifact, { toolCallId: "call-1", ...payload });
	});

	it("ignores a result without a valid artifact", () => {
		assert.equal(artifactFromDetails(undefined, "call-1"), null);
		assert.equal(artifactFromDetails({ artifact: { title: "x" } }, "call-1"), null);
		// A path escape recorded by hand must not become a served URL.
		assert.equal(
			artifactFromDetails({ artifact: { ...payload, file: { scope: "workspace", path: "../../etc/passwd" } } }, "c"),
			null,
		);
	});

	it("accepts an http(s) external document and rejects other schemes", () => {
		const external = { ...payload, file: { scope: "external", url: "https://example.com/report.html" } };
		assert.notEqual(artifactFromDetails({ artifact: external }, "c"), null);
		const script = { ...payload, file: { scope: "external", url: "javascript:alert(1)" } };
		assert.equal(artifactFromDetails({ artifact: script }, "c"), null);
	});
});
