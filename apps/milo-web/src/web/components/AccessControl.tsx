// The workspace's approval mode, in the composer footer. Off, every mutating
// tool asks; on ("full access") the broker runs them without asking. Turning it
// on goes through a dialog: it removes a guardrail, so a stray click must not do
// it. Turning it off is immediate.
import { ShieldCheck, ShieldOff } from "lucide-react";
import { useState } from "react";
import { setFullAccess } from "../api.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { Button } from "../ui/components/button.tsx";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../ui/components/dialog.tsx";

export function AccessControl() {
	const sessionId = useStore((state) => state.sessionId);
	const fullAccess = useStore((state) => state.fullAccess);
	const loadCurrent = useStore((state) => state.loadCurrent);
	const setError = useStore((state) => state.setError);
	const [confirming, setConfirming] = useState(false);
	const [busy, setBusy] = useState(false);

	const apply = async (enabled: boolean): Promise<void> => {
		if (busy) return;
		setBusy(true);
		try {
			loadCurrent(await setFullAccess(sessionId, enabled));
			setConfirming(false);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border/70" />
			<button
				type="button"
				aria-pressed={fullAccess}
				onClick={() => (fullAccess ? void apply(false) : setConfirming(true))}
				title={fullAccess ? "关闭完全访问：恢复逐次审批" : "开启完全访问：跳过所有工具审批"}
				className={cn(
					"flex h-7 shrink-0 items-center gap-1.5 px-1 text-[11px] leading-4 transition-colors duration-150",
					fullAccess
						? "font-medium text-foreground hover:opacity-80"
						: "text-muted-foreground hover:text-foreground",
				)}
			>
				{fullAccess ? (
					<ShieldOff className="size-3.5 shrink-0" />
				) : (
					<ShieldCheck className="size-3.5 shrink-0" />
				)}
				{fullAccess ? "完全访问" : "需审批"}
			</button>

			<Dialog open={confirming} onOpenChange={setConfirming}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>开启完全访问？</DialogTitle>
						<DialogDescription>
							开启后，这个工作区里的工具调用不再询问：shell 命令、文件写入、MCP 工具都会直接执行。
							只在你信任当前目录时开启。
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button type="button" variant="ghost" onClick={() => setConfirming(false)}>
							取消
						</Button>
						<Button type="button" disabled={busy} onClick={() => void apply(true)}>
							开启完全访问
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
