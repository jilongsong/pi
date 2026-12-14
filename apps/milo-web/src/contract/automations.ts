// Automations: the stored definition, one run record, and the REST shapes the
// page uses. A run is a normal session, so this file never describes messages.
import { z } from "zod";

/** A repeating plan. `expr` is a five-field cron read in `timeZone`. */
export const cronScheduleSchema = z.object({
	kind: z.literal("cron"),
	expr: z.string().min(1),
	timeZone: z.string().min(1),
});
/** A single absolute moment. The automation disables itself after it fires. */
export const onceScheduleSchema = z.object({
	kind: z.literal("once"),
	at: z.number().int().positive(),
});
export const scheduleSchema = z.discriminatedUnion("kind", [cronScheduleSchema, onceScheduleSchema]);
export type Schedule = z.infer<typeof scheduleSchema>;
export type CronSchedule = z.infer<typeof cronScheduleSchema>;
export type OnceSchedule = z.infer<typeof onceScheduleSchema>;

/**
 * What a background run may touch. `readOnly` allows the read tools only;
 * `workspace` adds write/edit/bash; `fullAccess` skips the approval broker.
 */
export const automationAccessSchema = z.enum(["readOnly", "workspace", "fullAccess"]);
export type AutomationAccess = z.infer<typeof automationAccessSchema>;

/** Why a run did not happen, or did not finish. Rendered as-is by the page. */
export const automationRunStatusSchema = z.enum([
	"queued",
	"running",
	"ok",
	"attention",
	"failed",
	"aborted",
	"skipped",
]);
export type AutomationRunStatus = z.infer<typeof automationRunStatusSchema>;

export const automationSkipReasonSchema = z.enum([
	"overlap",
	"quiet-hours",
	"daily-limit",
	"cost-limit",
	"disabled",
	"workspace-missing",
	"missed",
	"queue-full",
]);
export type AutomationSkipReason = z.infer<typeof automationSkipReasonSchema>;

/** The structured conclusion a run produces; never parsed out of prose. */
export const automationReportSchema = z.object({
	status: z.enum(["ok", "attention", "failed"]),
	title: z.string(),
	summary: z.string(),
	items: z.array(z.string()).max(20).optional(),
	nextRunHint: z.string().optional(),
});
export type AutomationReport = z.infer<typeof automationReportSchema>;

export const automationRunSchema = z.object({
	id: z.string(),
	automationId: z.string(),
	/** The planned moment this run belongs to; together with the id it is the idempotency key. */
	scheduledAt: z.number(),
	trigger: z.enum(["schedule", "manual"]),
	status: automationRunStatusSchema,
	reason: automationSkipReasonSchema.optional(),
	/** Human-readable explanation for skipped/failed runs. */
	detail: z.string().optional(),
	sessionId: z.string().optional(),
	startedAt: z.number(),
	finishedAt: z.number().optional(),
	/** Cost of this run alone: every run gets a fresh session. */
	cost: z.number().optional(),
	report: automationReportSchema.optional(),
	/** `tool` when the model called `report`; `fallback` when the runner had to infer it. */
	reportSource: z.enum(["tool", "fallback"]).optional(),
});
export type AutomationRun = z.infer<typeof automationRunSchema>;

export const automationSchema = z.object({
	id: z.string(),
	name: z.string(),
	cwd: z.string(),
	enabled: z.boolean(),
	pausedReason: z.enum(["failures", "user"]).optional(),
	schedule: scheduleSchema,
	prompt: z.string(),
	access: automationAccessSchema,
	/** Extra tool names allowed on top of the access tier's baseline. */
	extraTools: z.array(z.string()),
	maxRunMinutes: z.number(),
	dailyRunLimit: z.number(),
	dailyCostLimitUsd: z.number(),
	overlap: z.enum(["skip", "queue", "replace"]),
	catchUp: z.enum(["none", "once"]),
	misfireGraceSeconds: z.number(),
	/** Runs that fall inside this window are skipped, with the reason shown in the list. */
	quietHours: z.object({ start: z.string(), end: z.string() }).nullable().optional(),
	/** Persisted rather than derived, so a missed run stays visible as overdue. */
	nextRunAt: z.number().nullable(),
	/** Reset by a successful run; three in a row pause the automation. */
	consecutiveFailures: z.number(),
	lastRun: automationRunSchema.optional(),
	createdAt: z.number(),
	updatedAt: z.number(),
});
export type Automation = z.infer<typeof automationSchema>;

/** Fields a client may set; ids, timestamps, and `nextRunAt` belong to the server. */
export const automationInputSchema = z.object({
	name: z.string().trim().min(1).max(80),
	prompt: z.string().trim().min(1).max(8000),
	schedule: scheduleSchema,
	access: automationAccessSchema,
	extraTools: z.array(z.string()).max(50),
	maxRunMinutes: z.number().int().min(1).max(120),
	dailyRunLimit: z.number().int().min(0).max(1000),
	dailyCostLimitUsd: z.number().min(0).max(1000),
	overlap: z.enum(["skip", "queue", "replace"]),
	catchUp: z.enum(["none", "once"]),
	misfireGraceSeconds: z.number().int().min(0).max(3600),
	quietHours: z
		.object({
			start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
			end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
		})
		.nullable()
		.optional(),
});
export type AutomationInput = z.infer<typeof automationInputSchema>;

export const automationPatchSchema = automationInputSchema.partial().extend({
	enabled: z.boolean().optional(),
	/** Clears a failure pause when the user re-enables the automation. */
	resume: z.boolean().optional(),
});
export type AutomationPatch = z.infer<typeof automationPatchSchema>;

export const schedulerStatusSchema = z.object({
	/** When the timer is armed for, regardless of whether anything will run then. */
	nextFireAt: z.number().nullable(),
	running: z.number(),
	queued: z.number(),
});
export type SchedulerStatus = z.infer<typeof schedulerStatusSchema>;

export const automationsResponseSchema = z.object({
	automations: z.array(automationSchema),
	scheduler: schedulerStatusSchema,
});
export type AutomationsResponse = z.infer<typeof automationsResponseSchema>;

export const automationRunsResponseSchema = z.object({
	runs: z.array(automationRunSchema),
});
export type AutomationRunsResponse = z.infer<typeof automationRunsResponseSchema>;

/** Preview powers the picker's "next 5 times" and its validation message. */
export const schedulePreviewRequestSchema = z.object({
	schedule: scheduleSchema,
	count: z.number().int().min(1).max(10).optional(),
});
export type SchedulePreviewRequest = z.infer<typeof schedulePreviewRequestSchema>;

export const schedulePreviewResponseSchema = z.object({
	/** Absent when the expression is invalid or can never fire. */
	next: z.array(z.number()).optional(),
	/** Human description, always present so the page never formats a cron itself. */
	describe: z.string(),
	error: z.string().optional(),
});
export type SchedulePreviewResponse = z.infer<typeof schedulePreviewResponseSchema>;
