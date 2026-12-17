// The workbench board: the projects, the requests, and the runs, folded into one
// page. Everything here is a pure function over facts the host already holds, so
// the rules (which project counts as stuck, what the focus card shows) are
// testable without a server, a clock, or a session.
import type { Project, SessionSummary } from "../contract/api.ts";
import type { Automation } from "../contract/automations.ts";
import type { UiTask } from "../contract/events.ts";
import type {
	WorkbenchAutomation,
	WorkbenchBoard,
	WorkbenchCard,
	WorkbenchFocus,
	WorkbenchInput,
	WorkbenchProject,
	WorkbenchProjectState,
	WorkbenchTask,
} from "../contract/workbench.ts";
import { pathKey } from "./projects.ts";
import { describeSchedule } from "./schedule.ts";

/** Longest argument summary the inbox shows; the full args stay in the session. */
const MAX_ARGS_TEXT = 120;

/** The argument a card should show, in the order a person recognizes them. */
const ARG_KEYS = ["command", "path", "file", "target", "url", "query"] as const;

/**
 * One line of a tool's arguments. A shell command and a file path are what a
 * person reads on a card, so they win over the JSON envelope; everything else
 * falls back to compact JSON. This is a trust boundary (the model wrote the
 * arguments), so a value that cannot be serialized reads as empty rather than
 * throwing the board away.
 */
export function summarizeArgs(args: unknown): string {
	if (args === null || args === undefined) return "";
	if (typeof args === "string") return clip(args);
	if (typeof args !== "object") return clip(String(args));
	const record = args as Record<string, unknown>;
	for (const key of ARG_KEYS) {
		const value = record[key];
		if (typeof value === "string" && value.length > 0) return clip(value);
	}
	try {
		return clip(JSON.stringify(args));
	} catch {
		return "";
	}
}

function clip(text: string): string {
	const oneLine = text.replace(/\s+/g, " ").trim();
	return oneLine.length > MAX_ARGS_TEXT ? `${oneLine.slice(0, MAX_ARGS_TEXT)}…` : oneLine;
}

/** What the collector needs; the service fills it in, the tests build it by hand. */
export type BoardFacts = {
	readonly now: number;
	readonly projects: readonly Project[];
	readonly sessions: readonly SessionSummary[];
	/** Task contract per session id; absent or null means "no contract". */
	readonly tasks: ReadonlyMap<string, UiTask | null>;
	readonly automations: readonly Automation[];
	readonly inputs: readonly WorkbenchInput[];
	/** Written cards by path key; absent means "no card for this project". */
	readonly cards: ReadonlyMap<string, WorkbenchCard>;
};

export function buildBoard(facts: BoardFacts): WorkbenchBoard {
	const sessions = [...facts.sessions].sort((left, right) => right.updatedAt - left.updatedAt);
	const byProject = new Map<string, SessionSummary[]>();
	for (const session of sessions) {
		const list = byProject.get(session.projectPath);
		if (list) list.push(session);
		else byProject.set(session.projectPath, [session]);
	}

	const waitingSessions = new Set(facts.inputs.map((input) => input.sessionId));
	const projects = facts.projects.map((project) =>
		toProject(project, byProject.get(project.path) ?? [], facts.tasks, waitingSessions, facts.cards, facts.now),
	);
	const inputs = [...facts.inputs];
	const automations = facts.automations.map(toAutomation);

	return {
		generatedAt: facts.now,
		counts: {
			projects: projects.length,
			running: sessions.filter((session) => session.running).length,
			waiting: inputs.length,
			automations: automations.length,
		},
		focus: pickFocus(projects, inputs, sessions, facts.tasks),
		projects,
		inputs,
		automations,
	};
}

function toProject(
	project: Project,
	sessions: readonly SessionSummary[],
	tasks: ReadonlyMap<string, UiTask | null>,
	waitingSessions: ReadonlySet<string>,
	cards: ReadonlyMap<string, WorkbenchCard>,
	now: number,
): WorkbenchProject {
	// The newest *unfinished* contract is the project's contract: an abandoned
	// older plan must not describe where the project stands, and neither should
	// the last one, already completed.
	const withTask = sessions.find((session) => {
		const candidate = tasks.get(session.id);
		return candidate && candidate.status !== "done" && candidate.status !== "cancelled";
	});
	const task = withTask ? toTask(tasks.get(withTask.id) ?? null, withTask) : null;
	const lastSession = sessions[0] ?? null;
	const lastActiveAt = Math.max(project.lastUsedAt, lastSession?.updatedAt ?? 0);

	const stored = cards.get(pathKey(project.path));
	// Clearing every field is how the person removes a card; an empty one would
	// otherwise keep the project "active" forever.
	const card = stored && hasContent(stored) ? stored : null;
	return {
		path: project.path,
		name: project.name,
		trusted: project.trusted,
		state: projectState(sessions, task, waitingSessions, card, now),
		card,
		sessionCount: Math.max(project.sessionCount, sessions.length),
		lastActiveAt,
		task,
		lastSession: lastSession ? { id: lastSession.id, title: lastSession.title } : null,
	};
}

function hasContent(card: WorkbenchCard): boolean {
	return card.goal.trim() !== "" || card.stage.trim() !== "" || card.nextStep.trim() !== "" || card.dueAt !== null;
}

/** A person is the bottleneck before a process is; open blockers outrank progress. */
function projectState(
	sessions: readonly SessionSummary[],
	task: WorkbenchTask | null,
	waitingSessions: ReadonlySet<string>,
	card: WorkbenchCard | null,
	now: number,
): WorkbenchProjectState {
	if (sessions.some((session) => waitingSessions.has(session.id))) return "waiting";
	if (sessions.some((session) => session.running)) return "running";
	if (task?.blocker) return "blocked";
	if (card?.dueAt !== null && card?.dueAt !== undefined && card.dueAt <= now) return "due";
	if (task || card) return "active";
	return "idle";
}

function toTask(task: UiTask | null, session: SessionSummary): WorkbenchTask | null {
	if (!task) return null;
	const stepsDone = task.steps.filter((step) => step.status === "done").length;
	return {
		sessionId: session.id,
		title: task.title,
		status: task.status,
		progress: task.progress,
		...(task.currentStep ? { currentStep: task.currentStep } : {}),
		...(task.nextAction ? { nextAction: task.nextAction } : {}),
		...(task.blockers.length > 0 ? { blocker: task.blockers[0]?.reason ?? "" } : {}),
		stepsDone,
		stepsTotal: task.steps.length,
		updatedAt: session.updatedAt,
	};
}

function toAutomation(automation: Automation): WorkbenchAutomation {
	const last = automation.lastRun;
	return {
		id: automation.id,
		name: automation.name,
		enabled: automation.enabled,
		cadence: describeSchedule(automation.schedule),
		nextRunAt: automation.nextRunAt,
		lastStatus: last?.status ?? null,
		lastAt: last?.finishedAt ?? last?.startedAt ?? null,
		lastTitle: last?.report?.title ?? null,
	};
}

/**
 * The focus card: whatever expires first, then whatever is running. Nothing is
 * more useful than "this one will refuse itself in three minutes".
 */
function pickFocus(
	projects: readonly WorkbenchProject[],
	inputs: readonly WorkbenchInput[],
	sessions: readonly SessionSummary[],
	tasks: ReadonlyMap<string, UiTask | null>,
): WorkbenchFocus | null {
	const approvals = inputs
		.filter((input): input is Extract<WorkbenchInput, { kind: "approval" }> => input.kind === "approval")
		.sort((left, right) => left.deadlineAt - right.deadlineAt);
	const first = approvals[0];
	if (first) {
		return {
			kind: "approval",
			inputId: first.id,
			sessionId: first.sessionId,
			projectName: first.projectName,
			sessionTitle: first.sessionTitle,
			toolName: first.toolName,
			argsText: first.argsText,
			createdAt: first.createdAt,
			deadlineAt: first.deadlineAt,
		};
	}

	const running = sessions.find((session) => session.running);
	if (!running) return null;
	const step = tasks.get(running.id)?.currentStep;
	const projectName = projects.find((project) => project.path === running.projectPath)?.name ?? running.projectPath;
	return {
		kind: "run",
		sessionId: running.id,
		projectName,
		sessionTitle: running.title,
		...(step ? { step } : {}),
	};
}
