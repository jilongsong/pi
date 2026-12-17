// The page must never show an API path; these cases pin the classification that
// keeps a restarting backend and a deleted session from looking the same.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApiFailure } from "../src/web/api.ts";
import { describeFailure, describeRuntimeFailure, failureText, isMissingSession } from "../src/web/lib/failure.ts";

describe("describeFailure", () => {
	it("reads a restarting backend as a temporary outage", () => {
		const failure = describeFailure(new ApiFailure("/api/v1/sessions", 502, "Bad Gateway"));
		assert.equal(failure.title, "本地服务没有响应");
		assert.equal(failure.retryable, true);
		assert.ok(!failure.title.includes("/api/"));
		assert.ok(!(failure.detail ?? "").includes("/api/"));
	});

	it("recognizes a session that no longer exists", () => {
		const cause = new ApiFailure("/api/v1/sessions/abc", 404, "Unknown session");
		assert.equal(isMissingSession(cause), true);
		const failure = describeFailure(cause);
		assert.equal(failure.title, "这个会话已经不在了");
		assert.ok(!(failure.detail ?? "").includes("/api/"));
	});

	it("keeps a 404 on any other route as a plain miss", () => {
		const cause = new ApiFailure("/api/v1/sessions/abc/files", 404, "no such file");
		assert.equal(isMissingSession(cause), false);
		assert.equal(describeFailure(cause).title, "没有找到要的内容");
		assert.equal(describeFailure(cause).detail, "no such file");
	});

	it("shows the kernel's own reason for a refused operation", () => {
		const failure = describeFailure(new ApiFailure("/api/v1/sessions/abc/prompt", 409, "会话正在运行"));
		assert.equal(failure.title, "操作没有完成");
		assert.equal(failure.detail, "会话正在运行");
		assert.equal(failure.retryable, false);
	});

	it("treats a network failure as retryable and path-free", () => {
		const failure = describeFailure(new TypeError("Failed to fetch"));
		assert.equal(failure.title, "连不上本地服务");
		assert.equal(failure.retryable, true);
		assert.ok(!(failure.detail ?? "").includes("/api/"));
	});

	it("summarizes a runtime failure without promising a retry", () => {
		const failure = describeRuntimeFailure("401 invalid api key");
		assert.equal(failure.title, "这次请求失败了");
		assert.equal(failure.detail, "401 invalid api key");
		assert.equal(failure.retryable, false);
	});

	it("formats one line for forms that render their own error text", () => {
		const text = failureText(new ApiFailure("/api/v1/projects", 400, "路径不存在"));
		assert.equal(text, "操作没有完成：路径不存在");
	});
});
