// A rail row is the only handle a person has on a session: the title must say
// what the work was, not where the directory is.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readableTitle } from "../src/contract/session-title.ts";
import { formatRelativeTime } from "../src/web/lib/session.ts";

describe("readableTitle", () => {
	it("drops a leading Windows path and keeps the task", () => {
		assert.equal(
			readableTitle("F:\\workspace\\pi\\apps\\milo-web  分析下该项目，我现在要优化产品体验", "新会话"),
			"分析下该项目，我现在要优化产品体验",
		);
	});

	it("drops a leading POSIX path", () => {
		assert.equal(readableTitle("/Users/dev/app: 跑一下测试", "新会话"), "跑一下测试");
	});

	it("falls back to the directory name when the message was only a path", () => {
		assert.equal(readableTitle("F:\\workspace\\pi\\apps\\milo-web", "新会话"), "milo-web");
		assert.equal(readableTitle("/home/dev/service/", "新会话"), "service");
	});

	it("collapses newlines and repeated spaces", () => {
		assert.equal(readableTitle("检查\n\n  未提交的\t改动", "新会话"), "检查 未提交的 改动");
	});

	it("leaves a path that is part of the sentence alone", () => {
		assert.equal(readableTitle("分析 /api/v1/events 的实现", "新会话"), "分析 /api/v1/events 的实现");
	});

	it("never returns an empty title", () => {
		assert.equal(readableTitle("   ", "新会话"), "新会话");
		assert.equal(readableTitle("", "新会话"), "新会话");
	});

	it("keeps the title within one line of text", () => {
		const long = readableTitle("字".repeat(200), "新会话");
		assert.equal(long.length, 121);
		assert.ok(long.endsWith("…"));
	});
});

describe("formatRelativeTime", () => {
	const now = new Date(2026, 11, 15, 10, 0, 0).getTime();

	it("counts minutes and hours within today", () => {
		assert.equal(formatRelativeTime(now - 20_000, now), "刚刚");
		assert.equal(formatRelativeTime(now - 5 * 60_000, now), "5 分钟前");
		assert.equal(formatRelativeTime(new Date(2026, 11, 15, 8, 30).getTime(), now), "1 小时前");
	});

	it("calls the previous calendar day 昨天, even under 24 hours", () => {
		assert.equal(formatRelativeTime(new Date(2026, 11, 14, 23, 50).getTime(), now), "昨天");
	});

	it("counts days up to a week, then shows a date", () => {
		assert.equal(formatRelativeTime(new Date(2026, 11, 12, 9, 0).getTime(), now), "3 天前");
		assert.equal(formatRelativeTime(new Date(2026, 11, 7, 9, 0).getTime(), now), "12/7");
	});
});
