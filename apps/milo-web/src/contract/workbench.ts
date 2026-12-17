// Shapes the workbench reads: projects as the board shows them, the requests
// waiting for a person, the scheduled runs, and the one thing that is asking
// right now.
//
// The rules that turn sessions and files into these shapes live in
// `server/workbench-board.ts`; this file is only the wire contract, so the
// collector's tests can build a board in memory and the page can validate it.
import { z } from "zod";

/** One project's task contract, flattened: the board never needs evidence rows. */
export const workbenchTaskSchema = z.object({
	sessionId: z.string(),
	title: z.string(),
	status: z.enum(["pending", "active", "blocked", "review", "done", "cancelled"]),
	/** 0..100, straight from the contract: the share of steps already done. */
	progress: z.number(),
	currentStep: z.string().optional(),
	nextAction: z.string().optional(),
	/** The first open blocker, verbatim: it is the reason the project is stuck. */
	blocker: z.string().optional(),
	stepsDone: z.number().int(),
	stepsTotal: z.number().int(),
	updatedAt: z.number(),
});
export type WorkbenchTask = z.infer<typeof workbenchTaskSchema>;

/**
 * The written layer: what a project is for and where it stands. Derived facts
 * (a task contract, a running session) go stale; a card is what the person
 * decided the project means, so it wins when both exist.
 */
export const workbenchCardSchema = z.object({
	goal: z.string().max(200),
	stage: z.string().max(200),
	nextStep: z.string().max(200),
	/** A deadline the person set; a card past it reads as `due`. */
	dueAt: z.number().nullable(),
	updatedAt: z.number(),
});
export type WorkbenchCard = z.infer<typeof workbenchCardSchema>;

/**
 * How a project reads at a glance. `waiting` beats `running` because a person
 * is the bottleneck; `blocked` beats `active` for the same reason; a card past
 * its deadline is `due` even when nothing else is happening.
 */
export const workbenchProjectStateSchema = z.enum(["waiting", "running", "blocked", "due", "active", "idle"]);
export type WorkbenchProjectState = z.infer<typeof workbenchProjectStateSchema>;

export const workbenchProjectSchema = z.object({
	path: z.string(),
	name: z.string(),
	trusted: z.boolean(),
	state: workbenchProjectStateSchema,
	/** The written card, when there is one; its stage and next step win below. */
	card: workbenchCardSchema.nullable(),
	sessionCount: z.number().int(),
	/** Newest session activity, so "3 天未动" is a fact rather than a guess. */
	lastActiveAt: z.number(),
	task: workbenchTaskSchema.nullable(),
	/** The newest session, the thing you open when the project row says nothing else. */
	lastSession: z.object({ id: z.string(), title: z.string() }).nullable(),
});
export type WorkbenchProject = z.infer<typeof workbenchProjectSchema>;

/**
 * A request waiting for an answer. Today the only kind is a tool approval; an
 * `ask_user_question` broker joins this union and the same inbox (S4 in
 * docs/workbench.md) rather than growing a second queue.
 */
export const workbenchInputSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("approval"),
		id: z.string(),
		sessionId: z.string(),
		projectPath: z.string(),
		projectName: z.string(),
		sessionTitle: z.string(),
		toolName: z.string(),
		/** One line of arguments, already shortened for display. */
		argsText: z.string(),
		createdAt: z.number(),
		/** When the broker stops waiting and refuses the call. */
		deadlineAt: z.number(),
	}),
]);
export type WorkbenchInput = z.infer<typeof workbenchInputSchema>;

export const workbenchAutomationSchema = z.object({
	id: z.string(),
	name: z.string(),
	enabled: z.boolean(),
	/** Human schedule, e.g. "每天 09:00"; the page does not parse cron. */
	cadence: z.string(),
	nextRunAt: z.number().nullable(),
	lastStatus: z.enum(["queued", "running", "ok", "failed", "aborted", "attention", "skipped"]).nullable(),
	lastAt: z.number().nullable(),
	lastTitle: z.string().nullable(),
});
export type WorkbenchAutomation = z.infer<typeof workbenchAutomationSchema>;

/**
 * The one thing the focus card shows: the approval that expires first, else a
 * session that is running, else nothing. The server picks it so the rule is
 * one place, not a condition in the view.
 */
export const workbenchFocusSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("approval"),
		inputId: z.string(),
		sessionId: z.string(),
		projectName: z.string(),
		sessionTitle: z.string(),
		toolName: z.string(),
		argsText: z.string(),
		/** Start of the window: with `deadlineAt` it gives the ring its share. */
		createdAt: z.number(),
		deadlineAt: z.number(),
	}),
	z.object({
		kind: z.literal("run"),
		sessionId: z.string(),
		projectName: z.string(),
		sessionTitle: z.string(),
		/** The contract's current step, when that session keeps one. */
		step: z.string().optional(),
	}),
]);
export type WorkbenchFocus = z.infer<typeof workbenchFocusSchema>;

export const workbenchBoardSchema = z.object({
	generatedAt: z.number(),
	counts: z.object({
		projects: z.number().int(),
		running: z.number().int(),
		waiting: z.number().int(),
		automations: z.number().int(),
	}),
	/** Null when nothing is running and nothing waits: the page shows the empty state. */
	focus: workbenchFocusSchema.nullable(),
	projects: z.array(workbenchProjectSchema),
	inputs: z.array(workbenchInputSchema),
	automations: z.array(workbenchAutomationSchema),
});
export type WorkbenchBoard = z.infer<typeof workbenchBoardSchema>;

/** Write one project card; `path` names the registry entry, never a file path. */
export const workbenchCardRequestSchema = z.object({
	path: z.string().min(1),
	card: z.object({
		goal: z.string().max(200),
		stage: z.string().max(200),
		nextStep: z.string().max(200),
		dueAt: z.number().nullable(),
	}),
});
export type WorkbenchCardRequest = z.infer<typeof workbenchCardRequestSchema>;

/** `dismiss` keeps the row out of the inbox without answering the session. */
export const workbenchInputDecisionSchema = z.object({ decision: z.enum(["once", "session", "always", "deny"]) });
export type WorkbenchInputDecision = z.infer<typeof workbenchInputDecisionSchema>;
