// The workbench inbox: one round envelope in the corner and a popover holding
// every request waiting for a person.
//
// A row is a real decision, not a mock: the four buttons call the server, and
// the session that asked decides with the same semantics the conversation's own
// approval bar uses (once / this session / always / deny). The popover closes
// when the click lands outside it, or on Escape.
import { Check, Mail } from "lucide-react";
import { useEffect, useRef } from "react";
import type { WorkbenchInput } from "../../contract/workbench.ts";
import { cn } from "../lib/utils.ts";
import { remainingText, useTick } from "../lib/useTick.ts";

const PILL = "inline-flex h-6 items-center rounded-full px-2.5 text-[11px] font-medium transition-colors";
const PILL_QUIET = `${PILL} bg-secondary text-foreground/80 hover:bg-selected`;

export function WorkbenchInbox({
	open,
	onOpenChange,
	inputs,
	onDecide,
}: {
	open: boolean;
	/** The focus card opens the same popover, so the state lives above. */
	onOpenChange: (open: boolean) => void;
	inputs: readonly WorkbenchInput[];
	onDecide: (id: string, decision: "once" | "session" | "always" | "deny") => void;
}) {
	const root = useRef<HTMLDivElement>(null);
	// Only tick while the popover is open: a closed inbox has nothing to count.
	const now = useTick(open && inputs.length > 0 ? 1000 : null);

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: MouseEvent): void => {
			if (!root.current?.contains(event.target as Node)) onOpenChange(false);
		};
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key === "Escape") onOpenChange(false);
		};
		document.addEventListener("mousedown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("mousedown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [open, onOpenChange]);

	return (
		<div ref={root} className="relative shrink-0">
			<button
				type="button"
				aria-label={inputs.length > 0 ? `待你答复，${inputs.length} 条` : "待你答复"}
				aria-expanded={open}
				onClick={() => onOpenChange(!open)}
				className={cn(
					"relative grid size-8 place-items-center rounded-full bg-surface text-muted-foreground",
					"shadow-[0_0_0_0.5px_rgb(0_0_0/0.07),0_1px_3px_rgb(0_0_0/0.07)]",
					"transition-colors duration-150 hover:text-foreground",
					open && "bg-secondary text-foreground",
				)}
			>
				<Mail className="size-4" />
				{inputs.length > 0 ? (
					<span className="absolute -right-1 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-destructive px-1 text-[10px] font-semibold tabular-nums text-destructive-foreground shadow-[0_0_0_2px_var(--surface)]">
						{inputs.length}
					</span>
				) : null}
			</button>

			{open ? (
				<div className="absolute right-0 top-[38px] z-30 w-[356px] overflow-hidden rounded-[16px] bg-popover shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_4px_12px_rgb(0_0_0/0.06),0_24px_56px_-18px_rgb(0_0_0/0.3)] backdrop-blur-xl">
					<div className="flex items-baseline gap-1.5 px-4 pb-2 pt-3">
						<b className="text-[13px] font-semibold">等你答复</b>
						<span className="text-[11px] tabular-nums text-muted-foreground">{inputs.length}</span>
						<span className="ml-auto text-[11px] text-muted-foreground">按到期</span>
					</div>

					{inputs.length === 0 ? (
						<div className="px-5 pb-5 pt-3 text-center">
							<span className="mx-auto mb-2 grid size-8 place-items-center rounded-full bg-accent text-accent-foreground">
								<Check className="size-4" />
							</span>
							<b className="block text-[13px] font-semibold">没有等你的事</b>
							<p className="mt-1 text-[11.5px] leading-[18px] text-muted-foreground">
								有需要你处理的审批，会出现在这里，也会推到飞书。
							</p>
						</div>
					) : (
						<ul>
							{inputs.map((input) => (
								<li key={input.id} className="px-4 pb-2.5 pt-2 shadow-[inset_0_0.5px_0_var(--border)]">
									<div className="flex items-center gap-1.5">
										<span className="size-1.5 shrink-0 rounded-full bg-destructive" />
										<span className="truncate text-[11px] text-muted-foreground">
											{input.projectName} · {input.sessionTitle}
										</span>
										<span className="ml-auto shrink-0 text-[11.5px] font-medium tabular-nums text-destructive-text">
											{remainingText(input.deadlineAt, now)}
										</span>
									</div>
									<div className="mt-0.5 truncate text-[12.5px] font-medium leading-[17px]">
										{input.toolName}
										{input.argsText ? <span className="font-normal text-muted-foreground"> {input.argsText}</span> : null}
									</div>
									<div className="mt-2 flex items-center gap-1.5">
										<button
											type="button"
											onClick={() => onDecide(input.id, "once")}
											className={`${PILL} bg-primary text-primary-foreground hover:brightness-110`}
										>
											允许一次
										</button>
										<button type="button" onClick={() => onDecide(input.id, "session")} className={PILL_QUIET}>
											本会话
										</button>
										<button type="button" onClick={() => onDecide(input.id, "always")} className={PILL_QUIET}>
											始终
										</button>
										<span className="flex-1" />
										<button type="button" onClick={() => onDecide(input.id, "deny")} className={PILL_QUIET}>
											拒绝
										</button>
									</div>
								</li>
							))}
						</ul>
					)}

					<div className="flex items-center gap-2 px-4 pb-3 pt-2 text-[11px] text-muted-foreground shadow-[inset_0_0.5px_0_var(--border)]">
						<span>飞书里也能答，先答生效</span>
					</div>
				</div>
			) : null}
		</div>
	);
}
