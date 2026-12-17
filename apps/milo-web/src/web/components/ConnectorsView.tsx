// 连接器：Milo 能坐进去的外部对话系统。
//
// 入口是卡片列表，点进去才是某个连接器的设置。飞书、企业微信、钉钉都长这样，
// 所以列表和详情分开：加一个连接器只是多一张卡，不用动这一层的结构。
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ConnectorDetail, ConnectorId, ConnectorSummary } from "../../contract/connectors.ts";
import { fetchConnector, fetchConnectors } from "../api.ts";
import { cn } from "../lib/utils.ts";
import { failureText } from "../lib/failure.ts";
import { useStore } from "../store.ts";
import { Button } from "../ui/components/button.tsx";
import { FeishuConnectorPanel } from "./FeishuConnectorPanel.tsx";

const STATE_TEXT: Record<ConnectorSummary["state"], { label: string; tone: string }> = {
	off: { label: "未启用", tone: "text-muted-foreground/55" },
	connecting: { label: "连接中", tone: "text-[var(--warning-text)]" },
	online: { label: "已连接", tone: "text-[#248a3d]" },
	error: { label: "出错", tone: "text-destructive-text" },
};

export function ConnectorsView({ active }: { active: boolean }) {
	const [list, setList] = useState<ConnectorSummary[] | null>(null);
	const [selected, setSelected] = useState<ConnectorId | null>(null);
	const [detail, setDetail] = useState<ConnectorDetail | null>(null);
	const [error, setError] = useState<string | null>(null);
	const version = useRef(0);
	const mounted = useRef(true);
	// A connector switching on shows up as a state change; the panel re-reads on save.
	const sessionId = useStore((state) => state.sessionId);

	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);

	const refreshList = async (): Promise<void> => {
		const token = ++version.current;
		try {
			const next = await fetchConnectors();
			if (version.current !== token || !mounted.current) return;
			setList(next.connectors);
			setError(null);
		} catch (cause) {
			if (version.current !== token || !mounted.current) return;
			setError(failureText(cause));
		}
	};

	const open = async (id: ConnectorId): Promise<void> => {
		setSelected(id);
		setDetail(null);
		try {
			const next = await fetchConnector(id);
			if (!mounted.current) return;
			setDetail(next);
			setError(null);
		} catch (cause) {
			if (!mounted.current) return;
			setError(failureText(cause));
		}
	};

	useEffect(() => {
		if (active) void refreshList();
	}, [active, sessionId]);

	if (selected) {
		return (
			<div className="flex flex-col gap-5 pb-10">
				<div className="flex items-center gap-2">
					<Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-[12px]" onClick={() => setSelected(null)}>
						<ChevronLeft className="size-3.5" />
						连接器
					</Button>
				</div>
				{detail ? (
					selected === "feishu" ? (
						<FeishuConnectorPanel detail={detail} onDetail={setDetail} />
					) : (
						<p className="text-[12.5px] text-muted-foreground/70">这个连接器的设置页还没做。</p>
					)
				) : error ? (
					<p className="text-[11.5px] leading-5 text-destructive-text">{error}</p>
				) : (
					<p className="text-[12px] text-muted-foreground/60">读取中…</p>
				)}
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-4 pb-10">
			<div>
				<h2 className="text-[15px] font-semibold">连接器</h2>
				<p className="mt-1 max-w-[560px] text-[12.5px] leading-5 text-muted-foreground/75">
					把外部对话系统接进 Milo。每个连接器自己管凭证与策略，进来的是同一个会话、同一套工具和审批。
				</p>
			</div>
			{error ? <p className="text-[11.5px] leading-5 text-destructive-text">{error}</p> : null}
			<div className="flex flex-col gap-2">
				{(list ?? []).map((connector) => (
					<button
						key={connector.id}
						type="button"
						onClick={() => void open(connector.id)}
						className="group flex w-full items-center gap-3 rounded-[12px] border border-border/60 bg-card/40 px-4 py-3 text-left transition-colors hover:bg-secondary/50"
					>
						<div className="min-w-0 flex-1">
							<div className="flex items-center gap-2">
								<span className="text-[13px] font-medium">{connector.name}</span>
								<span className={cn("text-[11px] tabular-nums", STATE_TEXT[connector.state].tone)}>
									{STATE_TEXT[connector.state].label}
								</span>
							</div>
							<p className="mt-0.5 text-[11.5px] leading-4 text-muted-foreground/65">{connector.description}</p>
							{connector.detail || connector.message ? (
								<p className="mt-1 truncate text-[11px] text-muted-foreground/50">{connector.detail ?? connector.message}</p>
							) : null}
						</div>
						<ChevronRight className="size-4 shrink-0 text-muted-foreground/35 transition-colors group-hover:text-muted-foreground/70" />
					</button>
				))}
				{list === null ? <p className="text-[12px] text-muted-foreground/60">读取中…</p> : null}
				<p className="mt-1 text-[11px] leading-4 text-muted-foreground/45">
					企业微信、钉钉等连接器接上后会出现在这里。
				</p>
			</div>
		</div>
	);
}
