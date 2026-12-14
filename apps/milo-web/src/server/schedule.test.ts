// Table-driven tests for the cron core. Every case pins a fixed instant so the
// result never depends on when or where the suite runs.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Schedule } from "../contract/automations.ts";
import {
	describeSchedule,
	formatInstant,
	isTimeZone,
	nextRunAfter,
	nextRunFor,
	nextRuns,
	parseCron,
	scheduleError,
} from "./schedule.ts";

const UTC = "UTC";
const SHANGHAI = "Asia/Shanghai";
const NEW_YORK = "America/New_York";

/** Parse or fail the test with the parser's own message. */
function spec(expr: string) {
	const parsed = parseCron(expr);
	if (parsed.kind === "error") throw new Error(`${expr}: ${parsed.message}`);
	return parsed.spec;
}

function iso(value: number | null): string | null {
	return value === null ? null : new Date(value).toISOString();
}

describe("parseCron", () => {
	it("expands ranges, lists, and steps", () => {
		assert.deepEqual(spec("*/15 9-17 * * 1-5").minute, [0, 15, 30, 45]);
		assert.deepEqual(spec("*/15 9-17 * * 1-5").hour, [9, 10, 11, 12, 13, 14, 15, 16, 17]);
		assert.deepEqual(spec("0,30 * * * *").minute, [0, 30]);
		assert.deepEqual(spec("5/20 * * * *").minute, [5, 25, 45]);
	});

	it("normalizes Sunday written as 7", () => {
		assert.deepEqual(spec("0 9 * * 7").weekday, [0]);
		assert.deepEqual(spec("0 9 * * 0,7").weekday, [0]);
	});

	it("normalizes whitespace in the stored expression", () => {
		assert.equal(spec("  0   9 *  * * ").expr, "0 9 * * *");
	});

	it("rejects malformed expressions with a field-specific message", () => {
		const cases: Array<[string, RegExp]> = [
			["* * * *", /5 段/],
			["61 * * * *", /分钟段.*超出/],
			["* 24 * * *", /小时段.*超出/],
			["* * 0 * *", /日段.*超出/],
			["* * * 13 *", /月段.*超出/],
			["* * * * 8", /星期段.*超出/],
			["*/0 * * * *", /步长必须大于 0/],
			["1-0 * * * *", /起止颠倒/],
			["MON * * * *", /不是数字/],
			["* * * * * *", /5 段/],
			[",1 * * * *", /空项/],
		];
		for (const [expr, pattern] of cases) {
			const parsed = parseCron(expr);
			assert.equal(parsed.kind, "error", expr);
			if (parsed.kind === "error") assert.match(parsed.message, pattern, expr);
		}
	});
});

describe("nextRunAfter", () => {
	it("returns the next matching minute in UTC", () => {
		const after = Date.UTC(2025, 0, 1, 8, 59);
		assert.equal(iso(nextRunAfter(spec("0 9 * * *"), after, UTC)), "2025-01-01T09:00:00.000Z");
	});

	it("is strictly after: a matching instant is not returned again", () => {
		const at = Date.UTC(2025, 0, 1, 9, 0);
		assert.equal(iso(nextRunAfter(spec("0 9 * * *"), at, UTC)), "2025-01-02T09:00:00.000Z");
	});

	it("skips to Monday on a Friday evening in Shanghai", () => {
		// Friday 2025-01-03 09:00 in Shanghai is 01:00Z.
		const after = Date.UTC(2025, 0, 3, 1, 0);
		assert.equal(iso(nextRunAfter(spec("0 9 * * 1-5"), after, SHANGHAI)), "2025-01-06T01:00:00.000Z");
	});

	it("advances a step expression inside the minute", () => {
		const after = Date.UTC(2025, 0, 1, 10, 5);
		assert.equal(iso(nextRunAfter(spec("*/30 * * * *"), after, UTC)), "2025-01-01T10:30:00.000Z");
	});

	it("finds a quarter-hour inside a working-hours window", () => {
		const after = Date.UTC(2025, 0, 1, 16, 50);
		assert.equal(iso(nextRunAfter(spec("*/15 9-17 * * *"), after, UTC)), "2025-01-01T17:00:00.000Z");
	});

	it("finds 29 February across years", () => {
		const after = Date.UTC(2025, 2, 1);
		assert.equal(iso(nextRunAfter(spec("0 0 29 2 *"), after, UTC)), "2028-02-29T00:00:00.000Z");
	});

	it("returns null when the date can never exist", () => {
		assert.equal(nextRunAfter(spec("0 0 30 2 *"), Date.UTC(2025, 0, 1), UTC), null);
	});

	it("returns null for an unknown time zone", () => {
		assert.equal(nextRunAfter(spec("0 9 * * *"), Date.UTC(2025, 0, 1), "Mars/Olympus"), null);
	});

	it("shifts past a DST gap instead of skipping the day", () => {
		// 2025-03-09 02:00 does not exist in New York; the job runs at 03:00 EDT.
		const after = Date.UTC(2025, 2, 8, 20, 0);
		assert.equal(iso(nextRunAfter(spec("0 2 * * *"), after, NEW_YORK)), "2025-03-09T07:00:00.000Z");
	});

	it("returns the earlier of two identical wall times after a DST fall-back", () => {
		// 2025-11-02 01:30 happens at 05:30Z (EDT) and 06:30Z (EST).
		const after = Date.UTC(2025, 10, 1, 12, 0);
		const first = nextRunAfter(spec("30 1 * * *"), after, NEW_YORK);
		assert.equal(iso(first), "2025-11-02T05:30:00.000Z");
		// Asking again from the first occurrence must not repeat the second one.
		assert.equal(iso(nextRunAfter(spec("30 1 * * *"), first ?? 0, NEW_YORK)), "2025-11-03T06:30:00.000Z");
	});

	it("keeps a daily job at the same wall time across the DST change", () => {
		const before = Date.UTC(2025, 2, 8, 13, 0); // 08:00 EST on Mar 8
		const run = nextRunAfter(spec("0 9 * * *"), before, NEW_YORK);
		assert.equal(iso(run), "2025-03-08T14:00:00.000Z"); // 09:00 EST
		const next = nextRunAfter(spec("0 9 * * *"), run ?? 0, NEW_YORK);
		assert.equal(iso(next), "2025-03-09T13:00:00.000Z"); // 09:00 EDT
	});
});

describe("nextRunFor", () => {
	it("handles single-shot schedules", () => {
		const schedule: Schedule = { kind: "once", at: Date.UTC(2025, 5, 1, 12, 0) };
		assert.equal(iso(nextRunFor(schedule, Date.UTC(2025, 4, 1))), "2025-06-01T12:00:00.000Z");
		assert.equal(nextRunFor(schedule, Date.UTC(2025, 6, 1)), null);
	});

	it("lists upcoming runs for a preview", () => {
		const schedule: Schedule = { kind: "cron", expr: "0 9 * * *", timeZone: UTC };
		assert.deepEqual(nextRuns(schedule, Date.UTC(2025, 0, 1, 10, 0), 3).map(iso), [
			"2025-01-02T09:00:00.000Z",
			"2025-01-03T09:00:00.000Z",
			"2025-01-04T09:00:00.000Z",
		]);
	});
});

describe("scheduleError", () => {
	it("accepts a valid repeating plan", () => {
		assert.equal(scheduleError({ kind: "cron", expr: "0 9 * * *", timeZone: SHANGHAI }, Date.now()), null);
	});

	it("rejects a plan that can never fire", () => {
		const error = scheduleError({ kind: "cron", expr: "0 0 30 2 *", timeZone: UTC }, Date.UTC(2025, 0, 1));
		assert.match(error ?? "", /永不触发/);
	});

	it("rejects a past single-shot plan", () => {
		const error = scheduleError({ kind: "once", at: 1000 }, 2000);
		assert.match(error ?? "", /已经过去/);
	});
});

describe("describeSchedule", () => {
	it("describes the shapes the picker produces", () => {
		const cases: Array<[string, string]> = [
			["0 9 * * *", "每天 09:00"],
			["30 18 * * 1-5", "工作日 18:30"],
			["0 8 * * 1", "周一 08:00"],
			["0 7 1 * *", "每月 1 日 07:00"],
			["*/15 * * * *", "每 15 分钟"],
			["0 */6 * * *", "每 6 小时（00 分）"],
			["5 4 * * *", "每天 04:05"],
		];
		for (const [expr, expected] of cases) {
			assert.equal(describeSchedule({ kind: "cron", expr, timeZone: UTC }), expected, expr);
		}
	});

	it("falls back to the expression it cannot describe", () => {
		assert.equal(describeSchedule({ kind: "cron", expr: "0 9 1,15 3,9 *", timeZone: UTC }), "自定义（0 9 1,15 3,9 *）");
	});

	it("describes a single shot in the local clock", () => {
		const at = new Date(2025, 11, 20, 9, 30).getTime();
		assert.equal(describeSchedule({ kind: "once", at }), "2025 年 12 月 20 日 09:30 运行一次");
	});
});

describe("formatInstant and isTimeZone", () => {
	it("formats an instant in its own zone", () => {
		assert.equal(formatInstant(Date.UTC(2025, 11, 20, 1, 0), SHANGHAI), "12 月 20 日 09:00");
	});

	it("validates zone names at the boundary", () => {
		assert.equal(isTimeZone(SHANGHAI), true);
		assert.equal(isTimeZone("East/Nowhere"), false);
	});
});
