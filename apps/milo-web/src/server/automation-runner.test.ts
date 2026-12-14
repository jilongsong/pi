// Runner tests: one run from dispatch to record, against a fake session host.
// The cases are exactly the outcomes the list has to explain — a tool report, a
// fallback, a timeout, a user stop, a dead session — plus the slot count, which
// has to include a run whose session does not exist yet.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { Automation, AutomationReport } from "../contract/automations.ts";
import type { SessionSnapshot } from "../contract/api.ts";
import type { UiEvent } from "../contract/events.ts";
import { AutomationRunner } from "./automation-runner.ts";
import { AutomationStore } from "./automation-store.ts";
import type { HostedSession, SessionHost } from "./session-host.ts";
import type { AutomationRunContext } from "./tools/automation.ts";

const root = mkdtempSync(join(tmpdir(), "milo-runner-"));
after(() => rmSync(root, { recursive: true, force: true }));

const NOW = 1_700_000_000_000;

type Behaviour = {
	/** The assistant's final text; the fallback report reads it. */
	text?: string;
	/** Handed to the run context, the way the `report` tool does. */
	report?: AutomationReport;
	/** Never settles until aborted: exercises the timeout and the stop. */
	hang?: boolean;
};

class FakeHosted {
	readonly id: string;
	readonly session: { setSessionName: (name: string) => void; isStreaming: boolean };
	name: string | undefined;
	prompts: string[] = [];
	aborted = false;
	readonly behaviour: Behaviour;
	readonly #listeners = new Set<(event: UiEvent) => void>();
	readonly #wake: Array<() => void> = [];

	constructor(id: string, behaviour: Behaviour) {
		this.id = id;
		this.behaviour = behaviour;
		this.session = {
			setSessionName: (name: string) => {
				this.name = name;
			},
			isStreaming: false,
		};
	}

	subscribe(listener: (event: UiEvent) => void): () => void {
		this.#listeners.add(listener);
		return () => {
			this.#listeners.delete(listener);
		};
	}

	#emit(event: UiEvent): void {
		for (const listener of this.#listeners) listener(event);
	}

	async prompt(text: string): Promise<void> {
		this.prompts.push(text);
		if (this.behaviour.hang) await new Promise<void>((resolve) => this.#wake.push(resolve));
		this.#emit({ kind: "status", isStreaming: false });
	}

	async abort(): Promise<void> {
		this.aborted = true;
		const waiting = [...this.#wake];
		this.#wake.length = 0;
		for (const wake of waiting) wake();
		this.#emit({ kind: "status", isStreaming: false });
	}

	snapshot(): SessionSnapshot {
		const text = this.behaviour.text;
		return {
			id: this.id,
			cwd: "/work/project",
			model: "test",
			isStreaming: false,
			messages: text === undefined ? [] : [{ role: "assistant", blocks: [{ type: "text", text }] }],
			usage: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, cost: 0.25 },
		} as unknown as SessionSnapshot;
	}
}

class FakeHost {
	readonly cwd = "/work/project";
	readonly contexts: AutomationRunContext[] = [];
	readonly hosted: FakeHosted[] = [];
	behaviour: Behaviour = {};
	/** Held open to inspect the slot count while a session is still being built. */
	gate: Promise<void> | null = null;
	failCreate = false;

	async createBackground(_cwd: string, context: AutomationRunContext): Promise<HostedSession> {
		this.contexts.push(context);
		if (this.gate) await this.gate;
		if (this.failCreate) throw new Error("no session for you");
		if (this.behaviour.report) context.onReport(this.behaviour.report);
		const hosted = new FakeHosted(`session-${this.hosted.length + 1}`, this.behaviour);
		this.hosted.push(hosted);
		return hosted as unknown as HostedSession;
	}

	asHost(): SessionHost {
		return this as unknown as SessionHost;
	}
}

function automation(overrides: Partial<Automation> = {}): Automation {
	return {
		id: "a1",
		name: "每日站会",
		cwd: "/work/project",
		enabled: true,
		schedule: { kind: "cron", expr: "0 9 * * *", timeZone: "UTC" },
		prompt: "看一下 {{workspace}} 的改动",
		access: "readOnly",
		extraTools: [],
		maxRunMinutes: 10,
		dailyRunLimit: 50,
		dailyCostLimitUsd: 2,
		overlap: "skip",
		catchUp: "once",
		misfireGraceSeconds: 600,
		nextRunAt: NOW,
		consecutiveFailures: 0,
		createdAt: NOW,
		updatedAt: NOW,
		...overrides,
	};
}

function setup(): { host: FakeHost; store: AutomationStore; runner: AutomationRunner } {
	const store = new AutomationStore(mkdtempSync(join(root, "case-")));
	store.list().push(automation());
	const host = new FakeHost();
	return { host, store, runner: new AutomationRunner(host.asHost(), store, () => NOW) };
}

/** Let the run finish its awaits: session creation, settle, record. */
async function settle(rounds = 4): Promise<void> {
	for (let index = 0; index < rounds; index += 1) await new Promise((resolve) => setImmediate(resolve));
}

describe("recorded outcome", () => {
	it("records the tool report, the session, and the cost", async () => {
		const { host, store, runner } = setup();
		host.behaviour = { report: { status: "attention", title: "有 3 个次要版本", summary: "两个依赖可以升。", items: ["升 x"] } };
		const run = await runner.run(automation(), "schedule", NOW);
		assert.equal(run.status, "attention");
		assert.equal(run.reportSource, "tool");
		assert.equal(run.report?.title, "有 3 个次要版本");
		assert.equal(run.sessionId, "session-1");
		assert.equal(run.cost, 0.25);
		assert.equal(host.hosted[0]?.name, "自动化 · 每日站会");
		assert.equal(host.hosted[0]?.prompts[0], "看一下 /work/project 的改动");
		assert.equal(store.readState("a1", 1)[0]?.includes("有 3 个次要版本"), true);
		assert.equal(store.lastRun("a1")?.status, "attention");
	});

	it("falls back to the last assistant text when the model skips the tool", async () => {
		const { host, store, runner } = setup();
		host.behaviour = { text: "# 没有新内容\n今天没有需要注意的改动。" };
		const run = await runner.run(automation(), "schedule", NOW);
		assert.equal(run.status, "ok");
		assert.equal(run.reportSource, "fallback");
		assert.equal(run.report?.title, "没有新内容");
		assert.equal(run.report?.summary.includes("没有需要注意的改动"), true);
		assert.equal(store.lastRun("a1")?.status, "ok");
	});

	it("fails the run when no session can be created", async () => {
		const { host, store, runner } = setup();
		host.failCreate = true;
		const run = await runner.run(automation(), "schedule", NOW);
		assert.equal(run.status, "failed");
		assert.match(run.detail ?? "", /无法创建工作区会话/);
		assert.equal(store.lastRun("a1")?.status, "failed");
		assert.equal(runner.activeCount(), 0);
	});
});

describe("stopping", () => {
	it("records a user stop as aborted and aborts the session", async () => {
		const { host, store, runner } = setup();
		host.behaviour = { hang: true };
		const pending = runner.run(automation(), "schedule", NOW);
		await settle(2);
		assert.equal(runner.running("a1"), true);
		runner.stop("a1");
		const run = await pending;
		assert.equal(run.status, "aborted");
		assert.equal(run.detail, "这次运行被停止。");
		assert.equal(host.hosted[0]?.aborted, true);
		assert.equal(store.lastRun("a1")?.status, "aborted");
	});

	it("fails a run that outlives its timeout", async () => {
		const { host, runner } = setup();
		host.behaviour = { hang: true };
		const run = await runner.run(automation({ maxRunMinutes: 0.002 }), "schedule", NOW);
		assert.equal(run.status, "failed");
		assert.match(run.detail ?? "", /超过/);
		assert.equal(host.hosted[0]?.aborted, true);
	});
});

describe("slots", () => {
	it("counts a run before its session exists", async () => {
		const { host, runner } = setup();
		let release = (): void => {};
		host.gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const pending = runner.run(automation(), "schedule", NOW);
		await Promise.resolve();
		assert.equal(runner.activeCount(), 1);
		assert.equal(runner.running("a1"), true);
		host.gate = null;
		release();
		await pending;
		assert.equal(runner.activeCount(), 0);
	});

	it("holds two runs of one automation apart", async () => {
		const { host, runner } = setup();
		host.behaviour = { hang: true };
		const first = runner.run(automation(), "schedule", NOW);
		const second = runner.run(automation(), "schedule", NOW + 1000);
		await settle(2);
		assert.equal(runner.activeCount(), 2);
		runner.stop("a1");
		const [one, two] = await Promise.all([first, second]);
		assert.equal(one.status, "aborted");
		assert.equal(two.status, "aborted");
		assert.equal(runner.activeCount(), 0);
	});
});
