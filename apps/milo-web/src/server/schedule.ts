// Cron parsing and next-run computation for automations.
//
// Pure: nothing here reads a clock or the file system, so every rule (time zone,
// DST, "never fires") is testable against fixed instants. The caller supplies
// "now" and the time zone the expression is written in.
//
// Wall-clock arithmetic, not elapsed-time arithmetic: "every day at 09:00" must
// still be 09:00 after a DST change or a suspended laptop.
import type { Schedule } from "../contract/automations.ts";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
/** Four years covers 2/29; a schedule that cannot fire inside it never will. */
const MAX_SEARCH_DAYS = 1466;
/** A DST gap is at most two hours; shifting past one keeps a daily job from vanishing. */
const MAX_GAP_SHIFT_MINUTES = 180;

/** A parsed five-field expression. All arrays are sorted ascending and unique. */
export type CronSpec = {
	readonly expr: string;
	readonly minute: readonly number[];
	readonly hour: readonly number[];
	readonly day: readonly number[];
	readonly month: readonly number[];
	/** 0 = Sunday. A source `7` is normalized to `0`. */
	readonly weekday: readonly number[];
};

export type ParseCronResult = { kind: "ok"; spec: CronSpec } | { kind: "error"; message: string };

type Field = { name: string; min: number; max: number };

const FIELDS: readonly Field[] = [
	{ name: "分钟", min: 0, max: 59 },
	{ name: "小时", min: 0, max: 23 },
	{ name: "日", min: 1, max: 31 },
	{ name: "月", min: 1, max: 12 },
	{ name: "星期", min: 0, max: 7 },
];

type FieldResult = { kind: "ok"; values: number[] } | { kind: "error"; message: string };

const WEEKDAY_NAMES = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

/** Digits only: cron has no names here, which keeps the error messages specific. */
function parseField(text: string, field: Field): FieldResult {
	const values = new Set<number>();
	for (const part of text.split(",")) {
		const item = part.trim();
		if (item.length === 0) return { kind: "error", message: `${field.name}段有空项` };
		const slash = item.indexOf("/");
		const body = slash < 0 ? item : item.slice(0, slash);
		const stepText = slash < 0 ? undefined : item.slice(slash + 1);
		let step = 1;
		if (stepText !== undefined) {
			if (!/^\d+$/.test(stepText)) {
				return { kind: "error", message: `${field.name}段的步长 "${stepText}" 不是数字` };
			}
			step = Number(stepText);
			if (step < 1) return { kind: "error", message: `${field.name}段的步长必须大于 0` };
		}
		let start: number;
		let end: number;
		if (body === "*") {
			start = field.min;
			end = field.max;
		} else if (body.includes("-")) {
			const [from, to] = body.split("-");
			if (!from || !to || !/^\d+$/.test(from) || !/^\d+$/.test(to)) {
				return { kind: "error", message: `${field.name}段的范围 "${body}" 格式应为 起-止` };
			}
			start = Number(from);
			end = Number(to);
			if (start > end) return { kind: "error", message: `${field.name}段的范围 "${body}" 起止颠倒` };
		} else {
			if (!/^\d+$/.test(body)) return { kind: "error", message: `${field.name}段 "${item}" 不是数字` };
			start = Number(body);
			// "5/15" means "from 5 to the field maximum, every 15" in Vixie cron.
			end = stepText === undefined ? start : field.max;
		}
		if (start < field.min || end > field.max) {
			return {
				kind: "error",
				message: `${field.name}段 "${item}" 超出 ${field.min}-${field.max}`,
			};
		}
		for (let value = start; value <= end; value += step) values.add(value);
	}
	if (values.size === 0) return { kind: "error", message: `${field.name}段没有有效取值` };
	return { kind: "ok", values: [...values].sort((left, right) => left - right) };
}

/** Parse a five-field expression: minute, hour, day of month, month, day of week. */
export function parseCron(expr: string): ParseCronResult {
	const fields = expr.trim().split(/\s+/);
	if (fields.length !== 5) {
		return { kind: "error", message: `cron 需要 5 段（分 时 日 月 星期），当前 ${fields.length} 段` };
	}
	const parsed: number[][] = [];
	for (let index = 0; index < FIELDS.length; index += 1) {
		const field = FIELDS[index];
		const text = fields[index];
		if (!field || !text) return { kind: "error", message: "cron 段缺失" };
		const result = parseField(text, field);
		if (result.kind === "error") return result;
		parsed.push(result.values);
	}
	const [minute, hour, day, month, weekday] = parsed;
	if (!minute || !hour || !day || !month || !weekday) return { kind: "error", message: "cron 段缺失" };
	return {
		kind: "ok",
		spec: {
			expr: fields.join(" "),
			minute,
			hour,
			day,
			month,
			// 7 and 0 are both Sunday; normalize so display and comparison agree.
			weekday: [...new Set(weekday.map((value) => value % 7))].sort((left, right) => left - right),
		},
	};
}

/** True when `Intl` accepts the zone name. Guards user input at the wire boundary. */
export function isTimeZone(timeZone: string): boolean {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone });
		return true;
	} catch {
		return false;
	}
}

export type WallTime = { year: number; month: number; day: number; hour: number; minute: number };
type WallStamp = WallTime & { second: number };

/** Zone names are a small fixed set, so a plain map stays bounded. */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
	const existing = formatters.get(timeZone);
	if (existing) return existing;
	const created = new Intl.DateTimeFormat("en-US", {
		timeZone,
		hourCycle: "h23",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	});
	formatters.set(timeZone, created);
	return created;
}

/** The clock on the wall in `timeZone` at `instant`. */
function wallStampAt(instant: number, timeZone: string): WallStamp {
	const parts = formatterFor(timeZone).formatToParts(new Date(instant));
	const read = (type: Intl.DateTimeFormatPartTypes): number => {
		const found = parts.find((part) => part.type === type);
		return found ? Number(found.value) : 0;
	};
	// Some ICU builds report midnight as 24 even with h23; fold it back.
	return {
		year: read("year"),
		month: read("month"),
		day: read("day"),
		hour: read("hour") % 24,
		minute: read("minute"),
		second: read("second"),
	};
}

/** Offset of the zone at `instant`, in milliseconds east of UTC (negative west). */
function zoneOffsetMs(instant: number, timeZone: string): number {
	const stamp = wallStampAt(instant, timeZone);
	const asUtc = Date.UTC(stamp.year, stamp.month - 1, stamp.day, stamp.hour, stamp.minute, stamp.second);
	return asUtc - Math.floor(instant / 1000) * 1000;
}

/**
 * Turn a wall time into an instant, or null when that wall time does not exist.
 * Two matching instants (the repeated hour after a DST change) resolve to the
 * earliest, and the caller's next search skips the later one.
 */
function resolveWall(wall: WallTime, timeZone: string): number | null {
	const guess = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
	let earliest: number | null = null;
	// Sampling both sides of the day catches either DST offset.
	for (const probe of [-DAY_MS, 0, DAY_MS]) {
		const candidate = guess - zoneOffsetMs(guess + probe, timeZone);
		const stamp = wallStampAt(candidate, timeZone);
		if (stamp.year !== wall.year || stamp.month !== wall.month || stamp.day !== wall.day) continue;
		if (stamp.hour !== wall.hour || stamp.minute !== wall.minute) continue;
		if (earliest === null || candidate < earliest) earliest = candidate;
	}
	return earliest;
}

function addWallDays(wall: WallTime, days: number): WallTime {
	const date = new Date(Date.UTC(wall.year, wall.month - 1, wall.day) + days * DAY_MS);
	return {
		year: date.getUTCFullYear(),
		month: date.getUTCMonth() + 1,
		day: date.getUTCDate(),
		hour: 0,
		minute: 0,
	};
}

function addWallMinutes(wall: WallTime, minutes: number): WallTime {
	const date = new Date(Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, 0) + minutes * MINUTE_MS);
	return {
		year: date.getUTCFullYear(),
		month: date.getUTCMonth() + 1,
		day: date.getUTCDate(),
		hour: date.getUTCHours(),
		minute: date.getUTCMinutes(),
	};
}

function weekdayOf(wall: WallTime): number {
	return new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).getUTCDay();
}

/**
 * Resolve a scheduled wall time, shifting past a DST gap. A daily 02:30 job in a
 * zone that skips 02:00-03:00 runs at 03:00 that day instead of disappearing.
 */
function resolveWallRunning(wall: WallTime, timeZone: string): number | null {
	const direct = resolveWall(wall, timeZone);
	if (direct !== null) return direct;
	for (let shift = 1; shift <= MAX_GAP_SHIFT_MINUTES; shift += 1) {
		const candidate = resolveWall(addWallMinutes(wall, shift), timeZone);
		if (candidate !== null) return candidate;
	}
	return null;
}

/**
 * The first instant strictly after `after` that matches the expression, or null
 * when it can never match. `after` may be any millisecond value.
 */
export function nextRunAfter(spec: CronSpec, after: number, timeZone: string): number | null {
	if (!isTimeZone(timeZone)) return null;
	const start = Math.floor(after / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
	const startStamp = wallStampAt(start, timeZone);
	let day: WallTime = { ...startStamp, hour: 0, minute: 0 };
	let fromHour = startStamp.hour;
	let fromMinute = startStamp.minute;
	for (let offset = 0; offset < MAX_SEARCH_DAYS; offset += 1) {
		const dayMatches =
			spec.month.includes(day.month) &&
			spec.day.includes(day.day) &&
			spec.weekday.includes(weekdayOf(day));
		if (dayMatches) {
			for (const hour of spec.hour) {
				if (offset === 0 && hour < fromHour) continue;
				for (const minute of spec.minute) {
					if (offset === 0 && hour === fromHour && minute < fromMinute) continue;
					const at = resolveWallRunning({ ...day, hour, minute }, timeZone);
					if (at !== null && at > after) return at;
				}
			}
		}
		day = addWallDays(day, 1);
		fromHour = 0;
		fromMinute = 0;
	}
	return null;
}

/** The next `count` instants, stopping early when the schedule stops firing. */
export function nextRuns(schedule: Schedule, after: number, count: number): number[] {
	const times: number[] = [];
	let cursor = after;
	for (let index = 0; index < count; index += 1) {
		const next = nextRunFor(schedule, cursor);
		if (next === null) break;
		times.push(next);
		cursor = next;
	}
	return times;
}

/** The next instant a schedule fires, or null when it has no future occurrence. */
export function nextRunFor(schedule: Schedule, after: number): number | null {
	if (schedule.kind === "once") return schedule.at > after ? schedule.at : null;
	const parsed = parseCron(schedule.expr);
	if (parsed.kind === "error") return null;
	return nextRunAfter(parsed.spec, after, schedule.timeZone);
}

/** A parse error for a stored schedule, or null when it is usable. */
export function scheduleError(schedule: Schedule, after: number): string | null {
	if (schedule.kind === "once") {
		return schedule.at <= after ? "这个时间已经过去了" : null;
	}
	if (!isTimeZone(schedule.timeZone)) return `未知时区：${schedule.timeZone}`;
	const parsed = parseCron(schedule.expr);
	if (parsed.kind === "error") return parsed.message;
	if (nextRunAfter(parsed.spec, after, schedule.timeZone) === null) {
		return `表达式 "${schedule.expr}" 永不触发（例如 2 月 30 日）`;
	}
	return null;
}

function pad(value: number): string {
	return String(value).padStart(2, "0");
}

function clockText(hour: number, minute: number): string {
	return `${pad(hour)}:${pad(minute)}`;
}

/** Uniform step starting at `min`, e.g. [0,15,30,45] -> 15. */
export function stepOf(values: readonly number[]): number {
	if (values.length < 2) return 0;
	const step = values[1]! - values[0]!;
	if (values[0] !== 0) return 0;
	for (let index = 2; index < values.length; index += 1) {
		if (values[index]! - values[index - 1]! !== step) return 0;
	}
	return step;
}

function everyDay(spec: CronSpec): boolean {
	return spec.day.length === 31 && spec.month.length === 12 && spec.weekday.length === 7;
}

function weekdayLabel(days: readonly number[]): string {
	if (days.length === 5 && [1, 2, 3, 4, 5].every((day) => days.includes(day))) return "工作日";
	if (days.length === 7) return "每天";
	return days.map((day) => WEEKDAY_NAMES[day] ?? `星期${day}`).join("、");
}

/** Human description of a schedule; the page never formats a cron itself. */
export function describeSchedule(schedule: Schedule): string {
	if (schedule.kind === "once") {
		const date = new Date(schedule.at);
		return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日 ${clockText(date.getHours(), date.getMinutes())} 运行一次`;
	}
	const parsed = parseCron(schedule.expr);
	if (parsed.kind === "error") return schedule.expr;
	const spec = parsed.spec;
	const minuteStep = stepOf(spec.minute);
	if (minuteStep > 1 && spec.hour.length === 24 && everyDay(spec)) {
		return `每 ${minuteStep} 分钟`;
	}
	const hourStep = stepOf(spec.hour);
	if (minuteStep === 0 && spec.minute.length === 1 && hourStep > 1 && everyDay(spec)) {
		return `每 ${hourStep} 小时（${pad(spec.minute[0]!)} 分）`;
	}
	if (spec.minute.length === 1 && spec.hour.length === 1) {
		const time = clockText(spec.hour[0]!, spec.minute[0]!);
		if (everyDay(spec)) return `每天 ${time}`;
		if (spec.month.length === 12 && spec.day.length === 31) return `${weekdayLabel(spec.weekday)} ${time}`;
		if (spec.month.length === 12 && spec.weekday.length === 7 && spec.day.length === 1) {
			return `每月 ${spec.day[0]} 日 ${time}`;
		}
		if (spec.month.length === 12 && spec.weekday.length === 7) {
			return `每月 ${spec.day.join("、")} 日 ${time}`;
		}
		if (spec.month.length < 12 && spec.day.length === 1) {
			return `每年 ${spec.month.join("、")} 月 ${spec.day[0]} 日 ${time}`;
		}
	}
	return `自定义（${spec.expr}）`;
}

/** The wall-clock fields of an instant in its zone. */
export function wallTimeOf(instant: number, timeZone: string): WallTime {
	const stamp = wallStampAt(instant, timeZone);
	return { year: stamp.year, month: stamp.month, day: stamp.day, hour: stamp.hour, minute: stamp.minute };
}

/** The clock reading of an instant in its zone, for quiet-hours checks. */
export function wallClock(instant: number, timeZone: string): { hour: number; minute: number } {
	const stamp = wallStampAt(instant, timeZone);
	return { hour: stamp.hour, minute: stamp.minute };
}

/** The instant at which the zone's calendar day containing `instant` begins. */
export function startOfDay(instant: number, timeZone: string): number {
	const stamp = wallStampAt(instant, timeZone);
	const midnight = resolveWall({ year: stamp.year, month: stamp.month, day: stamp.day, hour: 0, minute: 0 }, timeZone);
	// A zone that skips midnight (some DST changes) still has a first minute; walk
	// forward until the wall clock is valid again.
	return midnight ?? resolveWallRunning({ year: stamp.year, month: stamp.month, day: stamp.day, hour: 0, minute: 0 }, timeZone) ?? instant;
}

/** One instant written in its own zone, e.g. "12月20日 09:00". */
export function formatInstant(instant: number, timeZone: string): string {
	const stamp = wallStampAt(instant, timeZone);
	return `${stamp.month} 月 ${stamp.day} 日 ${clockText(stamp.hour, stamp.minute)}`;
}
