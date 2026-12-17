// Tool approvals, on a Feishu card.
//
// A session already broadcasts `approval` to everyone listening, and the page
// answers the same request through `decideApproval`. So the chat does not own
// the approval: it is a second place to answer it. Whoever answers first wins,
// because the broker drops any later decision for an id it no longer holds.
import type { UiApproval } from "../../contract/events.ts";
import type { ApprovalDecision } from "../approvals.ts";
import type { FeishuSender } from "./api.ts";
import { approvalCard, approvalResolvedCard } from "./card.ts";

/** How an answer reads in the chat and on the resolved card. */
export const DECISION_LABELS: Record<ApprovalDecision, string> = {
	once: "允许一次",
	session: "本会话允许",
	always: "总是允许",
	deny: "拒绝",
};

/** Arguments worth showing on their own line: the first string field, trimmed. */
export function describeCall(toolName: string, args: unknown): string | undefined {
	if (typeof args !== "object" || args === null) return undefined;
	const record = args as Record<string, unknown>;
	for (const key of ["command", "path", "url", "query", "pattern", "name"]) {
		const value = record[key];
		if (typeof value !== "string" || value.trim().length === 0) continue;
		const single = value.replace(/\s+/g, " ").trim();
		return single.length > 120 ? `${single.slice(0, 120)}…` : single;
	}
	return undefined;
}

type PostedCard = { chatId: string; messageId?: string };

/** Posts approval cards and rewrites them once somebody answered. */
export class ApprovalCards {
	readonly #sender: FeishuSender;
	readonly #posted = new Map<string, PostedCard>();

	constructor(sender: FeishuSender) {
		this.#sender = sender;
	}

	/** True when this approval is waiting on a card in the chat. */
	has(approvalId: string): boolean {
		return this.#posted.has(approvalId);
	}

	/** Send the card. A failure is logged by the caller; the page dialog still works. */
	async ask(approval: UiApproval, chatId: string, sessionId: string): Promise<void> {
		const context = describeCall(approval.toolName, approval.args);
		const card = approvalCard({
			approvalId: approval.id,
			sessionId,
			toolName: approval.toolName,
			args: approval.args,
			...(context ? { context } : {}),
		});
		const sent = await this.#sender.create(chatId, "interactive", JSON.stringify(card));
		this.#posted.set(approval.id, { chatId, ...(sent.messageId ? { messageId: sent.messageId } : {}) });
	}

	/** Replace the card with what was decided, wherever the answer came from. */
	async resolve(approvalId: string, toolName: string, answer: string, by: string): Promise<void> {
		const posted = this.#posted.get(approvalId);
		if (!posted?.messageId) {
			this.#posted.delete(approvalId);
			return;
		}
		this.#posted.delete(approvalId);
		try {
			await this.#sender.patch(posted.messageId, JSON.stringify(approvalResolvedCard(toolName, answer, by)));
		} catch {
			// The card may have been recalled; the decision already applied.
		}
	}

	/** Drop the record of a request without touching its card (session disposed). */
	forget(approvalId: string): void {
		this.#posted.delete(approvalId);
	}
}
