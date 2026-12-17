// Tool approval for one hosted session.
//
// The kernel's `tool_call` extension hook is the only place a tool can be
// blocked before it runs. This file turns that hook into a pending request the
// page can answer over HTTP, with the same timeout and abort behavior whether
// the request came from a direct tool or from a nested codemode call.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { getAgentDir, isMcpToolName } from "@earendil-works/pi-coding-agent";
import type {
	ExtensionAPI,
	InlineExtension,
	ToolCallEvent,
	ToolCallEventResult,
} from "@earendil-works/pi-coding-agent";
import type { UiApproval } from "../contract/events.ts";

export type ApprovalDecision = "once" | "session" | "always" | "deny";

/** Tools that only read state. Everything else asks; a read tool still cannot write. */
const READ_ONLY_TOOLS = new Set([
	"read",
	"ls",
	"grep",
	"find",
	"glob",
	"web_search",
	"web_fetch",
	"fetch",
	// pi-web-access: reading results back and checking a claim are reads too.
	"get_search_content",
	"source_check",
	"tool_search",
	// Browser reads stay behind the panel's own AI-read switch; they do not need a
	// second confirmation. Navigating, clicking, typing and evaluating still ask.
	"browser_list_tabs",
	"browser_snapshot",
	"browser_get_text",
	"browser_read",
	"browser_screenshot",
	"browser_console",
	"browser_network",
	"browser_dialogs",
	"browser_wait_for",
	"browser_switch_tab",
	"browser_scroll",
	// Records the run's conclusion in memory; it writes nothing.
	"report",
	// Names a file the page may render: it stats a path inside the workspace and
	// records the registration in the transcript. Nothing is written or executed.
	"preview_file",

	// The task contract is session entries only: no file, no process, no network.
	"task_plan",
	"task_focus",
	"task_update",
	"task_evidence",
	"task_complete",
]);

/** How long a person has to answer before the call is refused. Also the inbox's countdown. */
export const APPROVAL_TIMEOUT_MS = 5 * 60_000;

/** `allowed`: tool names allowed everywhere. `fullAccess`: workspaces that skip the ask entirely. */
type ApprovalFile = { allowed: string[]; fullAccess: string[] };

/** How a background automation run resolves approvals when no page is watching. */
type UnattendedPolicy = {
	/** Tool names this automation may call on top of the read-only baseline. */
	readonly allowedTools: readonly string[];
	/** True for the `fullAccess` access tier: nothing asks. */
	readonly fullAccess: boolean;
	/**
	 * Whether this automation may call MCP tools. They are not in the read-only set
	 * (a server can write), so reaching them takes a tier the user chose knowingly.
	 */
	readonly allowMcp: boolean;
};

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

/**
 * Workspace keys are paths: compare them case-insensitively on Windows, where
 * the same directory can be spelled with different case, and verbatim elsewhere.
 */
function workspaceKey(path: string): string {
	const absolute = resolve(path);
	return process.platform === "win32" ? absolute.toLowerCase() : absolute;
}

/** Reads the persisted allow list and full-access workspaces; corrupt fields read as empty. */
function readApprovalFile(path: string): { allowed: Set<string>; fullAccess: Set<string> } {
	if (!existsSync(path)) return { allowed: new Set(), fullAccess: new Set() };
	try {
		const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<ApprovalFile>;
		const strings = (value: unknown): string[] =>
			Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
		return { allowed: new Set(strings(parsed.allowed)), fullAccess: new Set(strings(parsed.fullAccess)) };
	} catch {
		return { allowed: new Set(), fullAccess: new Set() };
	}
}

function writeApprovalFile(path: string, allowed: Set<string>, fullAccess: Set<string>): void {
	mkdirSync(dirname(path), { recursive: true });
	const temporary = `${path}.tmp`;
	const file: ApprovalFile = { allowed: [...allowed].sort(), fullAccess: [...fullAccess].sort() };
	writeFileSync(temporary, JSON.stringify(file, null, 2), "utf8");
	renameSync(temporary, path);
}

export class ApprovalBroker {
	#pending = new Map<string, PendingApproval>();
	#sessionAllowed = new Set<string>();
	#globalAllowed: Set<string>;
	#fullAccessWorkspaces: Set<string>;
	#fullAccess: boolean;
	#unattended: UnattendedPolicy | null;
	readonly #workspace: string;
	readonly #path: string;
	readonly #hooks: ApprovalHooks;

	constructor(
		hooks: ApprovalHooks,
		workspace: string,
		agentDir = getAgentDir(),
		unattended: UnattendedPolicy | null = null,
	) {
		this.#hooks = hooks;
		this.#path = join(agentDir, "milo-approvals.json");
		this.#workspace = workspaceKey(workspace);
		this.#unattended = unattended;
		const file = readApprovalFile(this.#path);
		this.#globalAllowed = file.allowed;
		this.#fullAccessWorkspaces = file.fullAccess;
		this.#fullAccess = this.#fullAccessWorkspaces.has(this.#workspace);
	}

	/** True when this workspace skips the ask for every tool. */
	fullAccess(): boolean {
		return this.#fullAccess || this.#unattended?.fullAccess === true;
	}

	/**
	 * Turn the workspace's blanket allow on or off, and persist it. Enabling also
	 * answers every request already waiting with "allow once", so no approval card
	 * is left behind after the switch.
	 */
	setFullAccess(enabled: boolean): void {
		if (enabled === this.#fullAccess) return;
		this.adoptFullAccess(enabled);
		try {
			writeApprovalFile(this.#path, this.#globalAllowed, this.#fullAccessWorkspaces);
		} catch {
			// The switch still applies to this process; a read-only agent directory
			// must not make the setting fail.
		}
	}

	/**
	 * Apply a decision already written by another session in the same workspace.
	 * Brokers cache the flag, so every open session must hear about a switch.
	 */
	adoptFullAccess(enabled: boolean): void {
		if (enabled === this.#fullAccess) return;
		this.#fullAccess = enabled;
		if (enabled) this.#fullAccessWorkspaces.add(this.#workspace);
		else this.#fullAccessWorkspaces.delete(this.#workspace);
		if (!enabled) return;
		for (const id of [...this.#pending.keys()]) this.decide(id, "once");
	}

	/** True when the call needs a decision from the user. */
	needsApproval(toolName: string): boolean {
		if (this.fullAccess()) return false;
		return (
			!READ_ONLY_TOOLS.has(toolName) &&
			!this.#sessionAllowed.has(toolName) &&
			!this.#globalAllowed.has(toolName)
		);
	}

	/**
	 * An unattended run has nobody to ask. Anything outside its tier is refused
	 * immediately, with a reason the run record can show, instead of waiting out
	 * the five-minute timeout and then failing obscurely.
	 */
	#unattendedBlock(toolName: string): ToolCallEventResult | undefined {
		if (!this.#unattended || this.#unattended.fullAccess) return undefined;
		if (READ_ONLY_TOOLS.has(toolName) || this.#unattended.allowedTools.includes(toolName)) return undefined;
		if (this.#unattended.allowMcp && isMcpToolName(toolName)) return undefined;
		return {
			block: true,
			reason: `该自动化未获授权执行 ${toolName}。可在自动化设置里授权这个工具，或以「完全访问」重新运行。`,
		};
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
		const unattendedBlock = this.#unattendedBlock(event.toolName);
		if (unattendedBlock) return unattendedBlock;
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
					writeApprovalFile(this.#path, this.#globalAllowed, this.#fullAccessWorkspaces);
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
