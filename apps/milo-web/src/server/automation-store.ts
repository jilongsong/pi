// Automation storage on disk.
//
//   ~/.milo/agent/automations/index.json         definitions, one atomic write
//   ~/.milo/agent/automations/<id>/runs.jsonl    append-only run records
//   ~/.milo/agent/automations/<id>/state.md      one line per finished run
//
// Runs are appended rather than rewritten: a run is small, and the runner
// updates one by appending its final record under the same id. Reads fold those
// records so callers only ever see the latest state of each run.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { Automation, AutomationRun } from "../contract/automations.ts";

const INDEX_VERSION = 1;
/** The injected summary reads the last few; the file keeps a longer tail. */
const MAX_STATE_LINES = 50;

type StoredIndex = { version: number; automations: Automation[] };

function readJsonLines(path: string): AutomationRun[] {
	if (!existsSync(path)) return [];
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch {
		return [];
	}
	const runs: AutomationRun[] = [];
	for (const line of text.split("\n")) {
		if (line.trim().length === 0) continue;
		try {
			runs.push(JSON.parse(line) as AutomationRun);
		} catch {
			// A torn last line from a crash must not hide the rest of the history.
		}
	}
	return runs;
}

export class AutomationStore {
	readonly #agent: string;
	readonly #root: string;
	readonly #indexPath: string;
	/**
	 * In-process single source of truth. The server is one thread, so callers
	 * mutate the returned list and call `persist()`; nothing else writes it.
	 */
	#cache: Automation[] | null = null;

	constructor(agentDir = getAgentDir()) {
		this.#agent = agentDir;
		this.#root = join(agentDir, "automations");
		this.#indexPath = join(this.#root, "index.json");
	}

	/** The agent directory this store writes under. */
	get agentDir(): string {
		return this.#agent;
	}

	/** The automation directory: `index.json` plus one folder per automation. */
	get directory(): string {
		return this.#root;
	}

	/** The live definitions. Mutate the result only through a following `persist()`. */
	list(): Automation[] {
		this.#cache ??= this.load();
		return this.#cache;
	}

	/** Write the cached definitions back to disk. */
	persist(): void {
		this.save(this.list());
	}

	/** Re-read from disk, for tests and for a file changed outside this process. */
	refresh(): void {
		this.#cache = this.load();
	}

	/** Definitions, or an empty list when the file is missing or unreadable. */
	load(): Automation[] {
		if (!existsSync(this.#indexPath)) return [];
		try {
			const parsed = JSON.parse(readFileSync(this.#indexPath, "utf8")) as Partial<StoredIndex>;
			return Array.isArray(parsed.automations) ? parsed.automations : [];
		} catch {
			return [];
		}
	}

	save(automations: readonly Automation[]): void {
		mkdirSync(this.#root, { recursive: true });
		const temporary = `${this.#indexPath}.tmp`;
		const body: StoredIndex = { version: INDEX_VERSION, automations: [...automations] };
		writeFileSync(temporary, JSON.stringify(body, null, 2), "utf8");
		renameSync(temporary, this.#indexPath);
	}

	appendRun(run: AutomationRun): void {
		const directory = join(this.#root, run.automationId);
		mkdirSync(directory, { recursive: true });
		appendFileSync(join(directory, "runs.jsonl"), `${JSON.stringify(run)}\n`, "utf8");
	}

	/** Newest first. `before` pages backwards by start time. */
	readRuns(automationId: string, limit: number, before?: number): AutomationRun[] {
		const path = join(this.#root, automationId, "runs.jsonl");
		const latest = new Map<string, AutomationRun>();
		for (const record of readJsonLines(path)) {
			if (before !== undefined && record.startedAt >= before) continue;
			latest.set(record.id, record);
		}
		return [...latest.values()].sort((left, right) => right.startedAt - left.startedAt).slice(0, limit);
	}

	lastRun(automationId: string): AutomationRun | undefined {
		return this.readRuns(automationId, 1)[0];
	}

	/** Runs that started at or after `since`; used by the quota checks. */
	runsSince(automationId: string, since: number): AutomationRun[] {
		const path = join(this.#root, automationId, "runs.jsonl");
		const latest = new Map<string, AutomationRun>();
		for (const record of readJsonLines(path)) {
			if (record.startedAt < since) continue;
			latest.set(record.id, record);
		}
		return [...latest.values()];
	}

	readState(automationId: string, limit: number): string[] {
		const path = join(this.#root, automationId, "state.md");
		if (!existsSync(path)) return [];
		try {
			const lines = readFileSync(path, "utf8").split("\n").filter((line) => line.trim().length > 0);
			return lines.slice(-limit);
		} catch {
			return [];
		}
	}

	appendState(automationId: string, line: string): void {
		const directory = join(this.#root, automationId);
		mkdirSync(directory, { recursive: true });
		const path = join(directory, "state.md");
		const existing = existsSync(path) ? readFileSync(path, "utf8").split("\n").filter((entry) => entry.trim()) : [];
		const next = [...existing, line].slice(-MAX_STATE_LINES);
		writeFileSync(path, `${next.join("\n")}\n`, "utf8");
	}

	/** Automation ids that have a history directory, for cleanup on delete. */
	historyIds(): string[] {
		if (!existsSync(this.#root)) return [];
		try {
			return readdirSync(this.#root, { withFileTypes: true })
				.filter((entry) => entry.isDirectory())
				.map((entry) => entry.name);
		} catch {
			return [];
		}
	}
}
