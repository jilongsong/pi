// Project resources can execute code (extensions) and change the prompt
// (settings, skills). The first time a folder is opened, ask before loading
// them; an explicit "no" stays visible so it can be changed without hunting.
import { ShieldCheck, ShieldQuestion } from "lucide-react";
import { useState } from "react";
import { setTrust } from "../api.ts";
import { useStore } from "../store.ts";
import { Button } from "../ui/components/button.tsx";

export function TrustBanner() {
	const sessionId = useStore((state) => state.sessionId);
	const projectTrusted = useStore((state) => state.projectTrusted);
	const trustRequired = useStore((state) => state.trustRequired);
	const cwd = useStore((state) => state.cwd);
	const loadCurrent = useStore((state) => state.loadCurrent);
	const setError = useStore((state) => state.setError);
	const [busy, setBusy] = useState(false);

	if (projectTrusted) return null;

	const decide = async (trusted: boolean): Promise<void> => {
		if (busy) return;
		setBusy(true);
		try {
			loadCurrent(await setTrust(sessionId, trusted));
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	return (
		<div
			className={
				trustRequired
					? "mx-4 mb-2 flex items-start gap-2 rounded-[12px] border border-running-text/30 bg-running-text/5 px-3 py-2"
					: "mx-4 mb-2 flex items-center gap-2 rounded-[10px] bg-secondary/60 px-3 py-1.5"
			}
		>
			{trustRequired ? (
				<ShieldQuestion className="mt-0.5 size-4 shrink-0 text-running-text" />
			) : (
				<ShieldCheck className="size-3.5 shrink-0 text-muted-foreground" />
			)}
			<div className="min-w-0 flex-1 text-[11.5px] leading-5 text-muted-foreground">
				{trustRequired ? (
					<>
						<span className="font-medium text-foreground">这个项目还没有被信任。</span>{" "}
						项目级设置、扩展、技能和 MCP 配置尚未加载（{cwd}）。
					</>
				) : (
					<>项目未受信任，项目级设置、扩展、技能和 MCP 配置未加载。</>
				)}
			</div>
			<div className="flex shrink-0 items-center gap-1">
				<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void decide(false)}>
					保持不受信任
				</Button>
				<Button type="button" size="sm" disabled={busy} onClick={() => void decide(true)}>
					信任并加载
				</Button>
			</div>
		</div>
	);
}
