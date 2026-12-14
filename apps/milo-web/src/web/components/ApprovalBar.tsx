// A tool call is waiting for a decision. The kernel blocks before execution, so
// this card is the only thing between the model and a shell command. "Session"
// and "always" write the policy the user explicitly chose; nothing is silent.
import { ShieldAlert } from "lucide-react";
import { decideApproval } from "../api.ts";
import { useStore } from "../store.ts";
import { Button } from "../ui/components/button.tsx";

function preview(args: unknown): string {
	try {
		const text = JSON.stringify(args, null, 2);
		return text.length > 900 ? `${text.slice(0, 900)}\n…` : text;
	} catch {
		return String(args);
	}
}

export function ApprovalBar() {
	const sessionId = useStore((state) => state.sessionId);
	const approvals = useStore((state) => state.approvals);
	const setError = useStore((state) => state.setError);
	const current = approvals[0];
	if (!current) return null;

	const decide = async (decision: "once" | "session" | "always" | "deny"): Promise<void> => {
		try {
			await decideApproval(sessionId, current.id, decision);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	return (
		<div className="animate-rise mb-2 rounded-[14px] border border-primary/25 bg-accent/50 px-3 py-2.5">
			<div className="flex items-start gap-2">
				<ShieldAlert className="mt-0.5 size-4 shrink-0 text-primary" />
				<div className="min-w-0 flex-1">
					<div className="flex items-baseline gap-2">
						<span className="text-[13px] font-medium leading-5">需要确认工具调用</span>
						<span className="font-mono text-[11px] text-muted-foreground">{current.toolName}</span>
						{approvals.length > 1 ? (
							<span className="text-[11px] text-muted-foreground">还有 {approvals.length - 1} 个</span>
						) : null}
					</div>
					<pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border/70 bg-background/70 px-2 py-1.5 font-mono text-[11px] leading-[18px] text-foreground/80">
						{preview(current.args)}
					</pre>
					<div className="mt-2 flex flex-wrap items-center gap-1.5">
						<Button size="sm" variant="destructive" onClick={() => void decide("deny")}>
							拒绝
						</Button>
						<Button size="sm" variant="primary" onClick={() => void decide("once")}>
							允许一次
						</Button>
						<Button size="sm" variant="secondary" onClick={() => void decide("session")}>
							本会话允许 {current.toolName}
						</Button>
						<Button size="sm" variant="outline" onClick={() => void decide("always")}>
							始终允许 {current.toolName}
						</Button>
					</div>
				</div>
			</div>
		</div>
	);
}
