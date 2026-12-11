// Tool approval for one hosted session.
//
// The kernel's `tool_call` extension hook is the only place a tool can be
// blocked before it runs. This file turns that hook into a pending request the
// page can answer over HTTP, with the same timeout and abort behavior whether
// the request came from a direct tool or from a nested codemode call.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type {
	ExtensionAPI,
	InlineExtension,
	ToolCallEvent,
	ToolCallEventResult,
} from "@earendil-works/pi-coding-agent";
import type { UiApproval } from "../contract/events.ts";

export type ApprovalDecision = "once" | "session" | "always" | "deny";

/** Tools that only read state. Everything else asks; a read tool still cannot write. */
const READ_ONLY_TOOLS = new Set(["read", "ls", "grep", "find", "glob", "web_search", "web_fetch", "fetch", "tool_search"]);

const APPROVAL_TIMEOUT_MS = 5 * 60_000;

type ApprovalFile = { allowed: string[] };

type PendingApproval = {
	request: UiApproval;
	resolve: (decision: ApprovalDecision) => void;
};

export type ApprovalHooks = {
	/** Called when a new request is waiting for the page. */
	onAsk: (request: UiApproval) => void;
	/** Called after the request was answered or timed out. */
	onResolved: (id: string) => void;
};

/** Reads the persisted "always allow" list; a corrupt file is treated as empty, not fatal. */
function readAllowedTools(path: string): Set<string> {
	if (!existsSync(path)) return new Set();
	try {
		const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<ApprovalFile>;
		return new Set(Array.isArray(parsed.allowed) ? parsed.allowed.filter((name) => typeof name === "string") : []);
	} catch {
		return new Set();
	}
}

function writeAllowedTools(path: string, allowed: Set<string>): void {
	mkdirSync(dirname(path), { recursive: true });
	const temporary = `${path}.tmp`;
	writeFileSync(temporary, JSON.stringify({ allowed: [...allowed].sort() }, null, 2), "utf8");
	renameSync(temporary, path);
}

export class ApprovalBroker {
	#pending = new Map<string, PendingApproval>();
	#sessionAllowed = new Set<string>();
	#globalAllowed: Set<string>;
	readonly #path: string;
	readonly #hooks: ApprovalHooks;

	constructor(hooks: ApprovalHooks, agentDir = getAgentDir()) {
		this.#hooks = hooks;
		this.#path = join(agentDir, "milo-approvals.json");
		this.#globalAllowed = readAllowedTools(this.#path);
	}

	/** True when the call needs a decision from the user. */
	needsApproval(toolName: string): boolean {
		return (
			!READ_ONLY_TOOLS.has(toolName) &&
			!this.#sessionAllowed.has(toolName) &&
			!this.#globalAllowed.has(toolName)
		);
	}

	pending(): UiApproval[] {
		return [...this.#pending.values()].map((entry) => entry.request);
	}

	has(id: string): boolean {
		return this.#pending.has(id);
	}

	/** Resolve a pending request. Returns false for an unknown or already answered id. */
	decide(id: string, decision: ApprovalDecision): boolean {
		const pending = this.#pending.get(id);
		if (!pending) return false;
		this.#pending.delete(id);
		this.#hooks.onResolved(id);
		pending.resolve(decision);
		return true;
	}

	/** Abort every pending request, used when the session is disposed. */
	close(): void {
		for (const [id, pending] of this.#pending) {
			this.#pending.delete(id);
			pending.resolve("deny");
			this.#hooks.onResolved(id);
		}
	}

	async request(event: ToolCallEvent, signal: AbortSignal | undefined): Promise<ToolCallEventResult | undefined> {
		if (!this.needsApproval(event.toolName)) return undefined;
		if (signal?.aborted) return { block: true, reason: "已取消：会话已中止。" };

		const id = randomUUID();
		const request: UiApproval = {
			id,
			toolCallId: event.toolCallId,
			toolName: event.toolName,
			args: event.input,
			createdAt: Date.now(),
		};

		const decision = await new Promise<ApprovalDecision>((resolve) => {
			const finish = (value: ApprovalDecision): void => {
				clearTimeout(timer);
				signal?.removeEventListener("abort", onAbort);
				resolve(value);
			};
			const timer = setTimeout(() => {
				if (!this.#pending.has(id)) return;
				this.#pending.delete(id);
				this.#hooks.onResolved(id);
				resolve("deny");
			}, APPROVAL_TIMEOUT_MS);
			const onAbort = (): void => {
				if (!this.#pending.has(id)) return;
				this.#pending.delete(id);
				this.#hooks.onResolved(id);
				resolve("deny");
			};
			signal?.addEventListener("abort", onAbort, { once: true });
			this.#pending.set(id, {
				request,
				resolve: (value) => {
					finish(value);
				},
			});
			this.#hooks.onAsk(request);
		});

		switch (decision) {
			case "deny":
				return { block: true, reason: "用户拒绝了这个工具调用。" };
			case "session":
				this.#sessionAllowed.add(event.toolName);
				return undefined;
			case "always":
				this.#globalAllowed.add(event.toolName);
				try {
					writeAllowedTools(this.#path, this.#globalAllowed);
				} catch {
					// The allow decision still applies to this process; a read-only agent
					// directory must not make the tool call fail.
				}
				return undefined;
			case "once":
				return undefined;
		}
	}
}

/** The inline extension that routes every mutating/executing tool call through the broker. */
export function createApprovalExtension(broker: ApprovalBroker): InlineExtension {
	return (pi: ExtensionAPI) => {
		pi.on("tool_call", (event, ctx) => broker.request(event, ctx.signal));
	};
}
