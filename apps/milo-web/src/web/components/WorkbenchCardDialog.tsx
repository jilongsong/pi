// The project card editor: the written layer of the board.
//
// Facts go stale — a running session ends, a task contract is completed — so the
// sentence the person wrote is stored and wins where it exists. This dialog is
// the only way to write it; the workbench's agent (S2) will use the same route.
import { useEffect, useState } from "react";
import type { WorkbenchProject } from "../../contract/workbench.ts";
import { saveWorkbenchCard } from "../api.ts";
import { useStore } from "../store.ts";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/components/dialog.tsx";

const FIELD =
	"h-8 w-full rounded-lg border border-border/80 bg-background px-2.5 text-[12.5px] outline-none placeholder:text-muted-foreground/60 focus:shadow-[0_0_0_3px_rgba(0,113,227,0.12)]";
const LABEL = "text-[11px] font-medium text-muted-foreground";

export function WorkbenchCardDialog({ project, onClose }: { project: WorkbenchProject; onClose: () => void }) {
	const card = project.card;
	const [goal, setGoal] = useState(card?.goal ?? "");
	const [stage, setStage] = useState(card?.stage ?? "");
	const [nextStep, setNextStep] = useState(card?.nextStep ?? "");
	const [due, setDue] = useState(card?.dueAt ? toDateInput(card.dueAt) : "");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	// The dialog is keyed by project, but a board refresh can replace the card
	// while it is open; keep the fields the person is typing in.
	useEffect(() => {
		setError(null);
	}, [project.path]);

	const submit = async (): Promise<void> => {
		setSaving(true);
		setError(null);
		try {
			await saveWorkbenchCard({
				path: project.path,
				card: { goal: goal.trim(), stage: stage.trim(), nextStep: nextStep.trim(), dueAt: fromDateInput(due) },
			});
			useStore.getState().bumpWorkbench();
			onClose();
		} catch {
			setError("没保存下来，稍后再试。");
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
			<DialogContent className="max-w-[420px] p-5">
				<DialogHeader>
					<DialogTitle>项目卡 · {project.name}</DialogTitle>
					<DialogDescription>
						写下来的是你的判断，优先于会话里推断出的状态；留空的字段回落到推断值。
					</DialogDescription>
				</DialogHeader>

				<div className="mt-3 flex flex-col gap-3">
					<label className="flex flex-col gap-1">
						<span className={LABEL}>目标</span>
						<input
							className={FIELD}
							value={goal}
							onChange={(event) => setGoal(event.target.value)}
							placeholder="这个项目要达成什么"
							maxLength={200}
						/>
					</label>
					<label className="flex flex-col gap-1">
						<span className={LABEL}>阶段</span>
						<input
							className={FIELD}
							value={stage}
							onChange={(event) => setStage(event.target.value)}
							placeholder="现在到哪一步了"
							maxLength={200}
						/>
					</label>
					<label className="flex flex-col gap-1">
						<span className={LABEL}>下一步</span>
						<input
							className={FIELD}
							value={nextStep}
							onChange={(event) => setNextStep(event.target.value)}
							placeholder="接下来先做什么"
							maxLength={200}
						/>
					</label>
					<label className="flex flex-col gap-1">
						<span className={LABEL}>截止日期</span>
						<input
							type="date"
							className={FIELD}
							value={due}
							onChange={(event) => setDue(event.target.value)}
							aria-label="截止日期"
						/>
					</label>
					{error ? <div className="text-[11.5px] text-destructive-text">{error}</div> : null}
				</div>

				<DialogFooter className="mt-4 flex items-center justify-between gap-2 sm:justify-between">
					<span className="text-[11px] text-muted-foreground">
						{card ? `上次更新 ${sinceLabel(card.updatedAt)}` : "还没有项目卡"}
					</span>
					<span className="flex gap-2">
						<button
							type="button"
							onClick={onClose}
							className="inline-flex h-8 items-center rounded-[8px] bg-secondary px-3 text-[12px] font-medium text-foreground/80 hover:bg-selected"
						>
							取消
						</button>
						<button
							type="button"
							disabled={saving}
							onClick={() => void submit()}
							className="inline-flex h-8 items-center rounded-[8px] bg-primary px-3 text-[12px] font-medium text-primary-foreground hover:brightness-110 disabled:opacity-50"
						>
							{saving ? "保存中…" : "保存"}
						</button>
					</span>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

/** `2026-11-30` in local time; the input has no time zone of its own. */
function toDateInput(at: number): string {
	const date = new Date(at);
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${date.getFullYear()}-${month}-${day}`;
}

/** A due date means the end of that day, so a card is not due at 00:00. */
function fromDateInput(value: string): number | null {
	if (value.length === 0) return null;
	const at = new Date(`${value}T23:59:59`);
	return Number.isNaN(at.getTime()) ? null : at.getTime();
}

function sinceLabel(at: number): string {
	const minutes = Math.floor((Date.now() - at) / 60_000);
	if (minutes < 1) return "刚刚";
	if (minutes < 60) return `${minutes} 分钟前`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours} 小时前`;
	return `${Math.floor(hours / 24)} 天前`;
}
