// The page's editing model for a plan.
//
// The stored form is a cron expression, but nobody types one by default: the
// form edits a draft with preset shapes and wheels, and this file converts
// between the two. Reverse detection reuses the server's parser, so the page
// never grows a second cron implementation.
import type { Schedule } from "../../contract/automations.ts";
import { parseCron, stepOf, wallTimeOf } from "../../server/schedule.ts";

export type PlanKind =
	| "daily"
	| "weekdays"
	| "weekly"
	| "monthly"
	| "everyMinutes"
	| "once"
	| "custom";

export type PlanDraft = {
	kind: PlanKind;
	timeZone: string;
	hour: number;
	minute: number;
	/** 0 = Sunday, matching cron. */
	weekday: number;
	/** 1-31. */
	day: number;
	everyMinutes: number;
	/** Local `YYYY-MM-DD`, only for the single-shot mode. */
	date: string;
	/** Raw expression, only for the custom mode. */
	expr: string;
};

const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

/** The machine's zone; automations are created where the user is. */
export function localTimeZone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function pad(value: number): string {
	return String(value).padStart(2, "0");
}

function localDate(instant: number): string {
	const date = new Date(instant);
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function defaultDraft(): PlanDraft {
	const timeZone = localTimeZone();
	const wall = wallTimeOf(Date.now(), timeZone);
	return {
		kind: "daily",
		timeZone,
		hour: 9,
		minute: 0,
		weekday: 1,
		day: 1,
		everyMinutes: 30,
		date: localDate(Date.now()),
		expr: `${wall.minute} ${wall.hour} * * *`,
	};
}

/** The expression a draft writes, or null when the draft has no expression yet. */
export function draftExpr(draft: PlanDraft): string | null {
	switch (draft.kind) {
		case "daily":
			return `${draft.minute} ${draft.hour} * * *`;
		case "weekdays":
			return `${draft.minute} ${draft.hour} * * 1-5`;
		case "weekly":
			return `${draft.minute} ${draft.hour} * * ${draft.weekday}`;
		case "monthly":
			return `${draft.minute} ${draft.hour} ${draft.day} * *`;
		case "everyMinutes":
			return `*/${draft.everyMinutes} * * * *`;
		case "custom":
			return draft.expr.trim() || null;
		case "once":
			return null;
	}
}

/** The local instant a single-shot draft points at. */
export function draftOnceInstant(draft: PlanDraft): number {
	const [year, month, day] = draft.date.split("-").map(Number);
	const date = new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1, draft.hour, draft.minute, 0, 0);
	return date.getTime();
}

export function draftToSchedule(draft: PlanDraft): Schedule {
	if (draft.kind === "once") return { kind: "once", at: draftOnceInstant(draft) };
	return { kind: "cron", expr: draftExpr(draft) ?? "", timeZone: draft.timeZone };
}

/** Detect the preset a stored schedule belongs to; anything else stays custom. */
export function draftFromSchedule(schedule: Schedule): PlanDraft {
	const base = defaultDraft();
	if (schedule.kind === "once") {
		const wall = wallTimeOf(schedule.at, base.timeZone);
		return { ...base, kind: "once", date: localDate(schedule.at), hour: wall.hour, minute: wall.minute };
	}
	const withZone: PlanDraft = { ...base, timeZone: schedule.timeZone, expr: schedule.expr };
	const parsed = parseCron(schedule.expr);
	if (parsed.kind === "error") return { ...withZone, kind: "custom" };
	const spec = parsed.spec;
	const flatDay = spec.day.length === 31;
	const flatMonth = spec.month.length === 12;
	const flatWeekday = spec.weekday.length === 7;
	const flatHour = spec.hour.length === 24;

	const minuteStep = stepOf(spec.minute);
	if (minuteStep > 1 && flatHour && flatDay && flatMonth && flatWeekday) {
		return { ...withZone, kind: "everyMinutes", everyMinutes: minuteStep };
	}
	const minute = spec.minute[0];
	const hour = spec.hour[0];
	if (spec.minute.length !== 1 || spec.hour.length !== 1 || minute === undefined || hour === undefined) {
		return { ...withZone, kind: "custom" };
	}
	if (flatMonth && flatDay && flatWeekday) return { ...withZone, kind: "daily", hour, minute };
	if (flatMonth && flatDay && spec.weekday.length === 5 && [1, 2, 3, 4, 5].every((day) => spec.weekday.includes(day))) {
		return { ...withZone, kind: "weekdays", hour, minute };
	}
	const weekday = spec.weekday[0];
	if (flatMonth && flatDay && spec.weekday.length === 1 && weekday !== undefined) {
		return { ...withZone, kind: "weekly", weekday, hour, minute };
	}
	const day = spec.day[0];
	if (flatMonth && flatWeekday && spec.day.length === 1 && day !== undefined) {
		return { ...withZone, kind: "monthly", day, hour, minute };
	}
	return { ...withZone, kind: "custom", hour, minute };
}

function weekdayOfWall(wall: { year: number; month: number; day: number }): number {
	return new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).getUTCDay();
}

/** "今天 09:00" / "明天 09:00" / "周三 09:00" / "12 月 20 日 09:00". */
export function describeNext(at: number, timeZone: string, now = Date.now()): string {
	const target = wallTimeOf(at, timeZone);
	const today = wallTimeOf(now, timeZone);
	const days = Math.round(
		(Date.UTC(target.year, target.month - 1, target.day) - Date.UTC(today.year, today.month - 1, today.day)) / 86_400_000,
	);
	const clock = `${pad(target.hour)}:${pad(target.minute)}`;
	if (days === 0) return `今天 ${clock}`;
	if (days === 1) return `明天 ${clock}`;
	if (days === 2) return `后天 ${clock}`;
	if (days > 2 && days < 7) return `${WEEKDAY_LABELS[weekdayOfWall(target)]} ${clock}`;
	const year = target.year === today.year ? "" : `${target.year} 年 `;
	return `${year}${target.month} 月 ${target.day} 日 ${clock}`;
}

/** "14 小时后" / "3 分钟后" / "刚刚"; empty for a time in the past. */
export function describeDistance(at: number, now = Date.now()): string {
	const delta = at - now;
	if (delta <= 0) return "";
	const minutes = Math.round(delta / 60_000);
	if (minutes < 1) return "不到 1 分钟后";
	if (minutes < 60) return `${minutes} 分钟后`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return `${hours} 小时后`;
	const days = Math.round(hours / 24);
	return `${days} 天后`;
}

/** Label for a preset chip. */
export const PLAN_PRESETS: ReadonlyArray<{ kind: PlanKind; label: string }> = [
	{ kind: "daily", label: "每天" },
	{ kind: "weekdays", label: "工作日" },
	{ kind: "weekly", label: "每周" },
	{ kind: "monthly", label: "每月" },
	{ kind: "everyMinutes", label: "每 N 分钟" },
	{ kind: "once", label: "仅一次" },
	{ kind: "custom", label: "自定义" },
];

export const WEEKDAY_NAMES = WEEKDAY_LABELS;
