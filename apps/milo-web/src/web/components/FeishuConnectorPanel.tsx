// 飞书连接器：把对话带进飞书群，也把飞书群的提问带进 Milo。
//
// 这一页只做三件事：看一眼连接状态、改凭证与策略、看它最近做了什么。会话与审批
// 都在 Milo 里正常可见——飞书只是另一个入口，不是另一套会话。
import { RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { FeishuConnectorDetail } from "../../contract/connectors.ts";
import type { FeishuConfig, FeishuLogEntry, FeishuState } from "../../contract/feishu.ts";
import { fetchConnector, patchConnector, startConnectorAuthorization, testConnector, toggleConnector } from "../api.ts";
import { failureText } from "../lib/failure.ts";
import { cn } from "../lib/utils.ts";
import { Button } from "../ui/components/button.tsx";
import { Input } from "../ui/components/input.tsx";
import { Switch } from "../ui/components/switch.tsx";

const STATE_LABELS: Record<FeishuState, { text: string; tone: string }> = {
	off: { text: "未启用", tone: "text-muted-foreground/60" },
	connecting: { text: "连接中", tone: "text-[var(--warning-text)]" },
	online: { text: "已连接", tone: "text-[#248a3d]" },
	error: { text: "出错", tone: "text-destructive-text" },
};

const LOG_TONE: Record<FeishuLogEntry["level"], string> = {
	info: "text-muted-foreground/70",
	warn: "text-[var(--warning-text)]",
	error: "text-destructive-text",
};

type Draft = Pick<
	FeishuConfig,
	| "appId"
	| "appSecret"
	| "projectPath"
	| "groupPolicy"
	| "streamingCard"
	| "approvalCards"
	| "larkUserToken"
	| "larkRefreshToken"
	| "redirectUri"
>;

function draftOf(config: FeishuConfig): Draft {
	return {
		appId: config.appId,
		appSecret: "",
		projectPath: config.projectPath,
		groupPolicy: config.groupPolicy,
		streamingCard: config.streamingCard,
		approvalCards: config.approvalCards,
		redirectUri: config.redirectUri,
		larkUserToken: "",
		larkRefreshToken: "",
	};
}

export function FeishuConnectorPanel({
	detail,
	onDetail,
}: {
	detail: FeishuConnectorDetail;
	onDetail: (next: FeishuConnectorDetail) => void;
}) {
	const [error, setError] = useState<string | null>(null);
	const [draft, setDraft] = useState<Draft>(() => draftOf(detail.config));
	const [saving, setSaving] = useState(false);
	const [testChat, setTestChat] = useState("");
	const mounted = useRef(true);

	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);

	const apply = (next: FeishuConnectorDetail): void => {
		onDetail(next);
		setError(null);
	};

	const save = async (): Promise<void> => {
		setSaving(true);
		try {
			apply((await patchConnector("feishu", draft)) as FeishuConnectorDetail);
			// The secret never comes back, so keep the field empty after a save.
			setDraft((current) => ({ ...current, appSecret: "", larkUserToken: "", larkRefreshToken: "" }));
		} catch (cause) {
			setError(failureText(cause));
		} finally {
			setSaving(false);
		}
	};

	const toggle = async (enabled: boolean): Promise<void> => {
		setSaving(true);
		try {
			apply((await toggleConnector("feishu", enabled)) as FeishuConnectorDetail);
		} catch (cause) {
			setError(failureText(cause));
		} finally {
			setSaving(false);
		}
	};

	/** Open Feishu's authorize page. The redirect comes back to this server. */
	const authorize = async (): Promise<void> => {
		setSaving(true);
		try {
			// Save the redirect first: the flow compares it with what is stored.
			apply((await patchConnector("feishu", { redirectUri: draft.redirectUri })) as FeishuConnectorDetail);
			const started = await startConnectorAuthorization("feishu");
			window.open(started.url, "_blank", "noopener");
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setSaving(false);
		}
	};

	const sendTest = async (): Promise<void> => {
		if (testChat.trim().length === 0) return;
		setSaving(true);
		try {
			apply((await testConnector("feishu", testChat.trim())) as FeishuConnectorDetail);
		} catch (cause) {
			setError(failureText(cause));
		} finally {
			setSaving(false);
		}
	};

	const refresh = async (): Promise<void> => {
		try {
			apply((await fetchConnector("feishu")) as FeishuConnectorDetail);
		} catch (cause) {
			setError(failureText(cause));
		}
	};

	const status = detail.summary;
	const enabled = detail.config.enabled;

	return (
		<div className="flex flex-col gap-6 pb-10">
			<div className="flex items-start justify-between gap-4">
				<div>
					<h2 className="text-[15px] font-semibold">飞书</h2>
					<p className="mt-1 max-w-[520px] text-[12.5px] leading-5 text-muted-foreground/75">
						长连接接收群与私聊消息，按 chat 建一个 Milo 会话；回答以流式卡片回帖，工具审批可以直接在飞书里点。
						不需要公网域名。
					</p>
				</div>
				<div className="flex shrink-0 items-center gap-3 pt-1">
					<span className={cn("text-[11.5px] tabular-nums", STATE_LABELS[status?.state ?? "off"].tone)}>
						{STATE_LABELS[status?.state ?? "off"].text}
						{detail.summary.detail ? ` · ${detail.summary.detail}` : ""}
					</span>
					<Switch
						checked={enabled}
						disabled={saving || !detail.summary.configured}
						onCheckedChange={(next) => void toggle(next)}
						aria-label="启用飞书连接器"
					/>
					<Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => void refresh()}>
						<RefreshCw className="size-3.5" />
					</Button>
				</div>
			</div>

			{detail.summary.message ? <p className="text-[12px] leading-5 text-muted-foreground/70">{detail.summary.message}</p> : null}
			{error ? <p className="text-[11.5px] leading-5 text-destructive-text">{error}</p> : null}

			<section className="rounded-[12px] border border-border/60">
				<header className="border-b border-border/50 px-4 py-2.5">
					<span className="text-[12.5px] font-medium">应用凭证</span>
					<p className="mt-0.5 text-[11px] leading-4 text-muted-foreground/60">
						开放平台的自建应用。事件订阅选「长连接」并勾选 im.message.receive_v1 与 card.action.trigger。
					</p>
				</header>
				<div className="grid grid-cols-2 gap-3 px-4 py-3">
					<label className="flex flex-col gap-1">
						<span className="text-[11px] text-muted-foreground/70">App ID</span>
						<Input
							value={draft.appId}
							placeholder="cli_…"
							onChange={(event) => setDraft((current) => ({ ...current, appId: event.target.value }))}
						/>
					</label>
					<label className="flex flex-col gap-1">
						<span className="text-[11px] text-muted-foreground/70">App Secret</span>
						<Input
							type="password"
							value={draft.appSecret}
							placeholder={detail.summary.configured ? "已保存，留空保持不变" : "输入 app secret"}
							onChange={(event) => setDraft((current) => ({ ...current, appSecret: event.target.value }))}
						/>
					</label>
					<label className="col-span-2 flex flex-col gap-1">
						<span className="text-[11px] text-muted-foreground/70">新会话建在哪个项目</span>
						<Input
							value={draft.projectPath}
							placeholder="留空则用当前项目，例如 F:\\workspace\\pi"
							onChange={(event) => setDraft((current) => ({ ...current, projectPath: event.target.value }))}
						/>
					</label>
				</div>
				<div className="flex flex-col gap-2 border-t border-border/50 px-4 py-3">
					<SwitchRow
						label="流式卡片"
						detail="回答边生成边改写同一张卡片；关掉则改用纯文本消息。"
						checked={draft.streamingCard}
						onChange={(next) => setDraft((current) => ({ ...current, streamingCard: next }))}
					/>
					<SwitchRow
						label="审批卡片"
						detail="工具需要确认时在群里发一张卡，四个按钮对应 Milo 的四个选项。"
						checked={draft.approvalCards}
						onChange={(next) => setDraft((current) => ({ ...current, approvalCards: next }))}
					/>
					<div className="flex items-center justify-between gap-4 py-1">
						<div>
							<p className="text-[12.5px]">群聊策略</p>
							<p className="mt-0.5 text-[11px] leading-4 text-muted-foreground/60">
								{replyPolicyText(draft.groupPolicy)}
							</p>
						</div>
						<div className="flex shrink-0 gap-1 rounded-[8px] bg-secondary/60 p-0.5">
							{(["mention", "all"] as const).map((policy) => (
								<button
									key={policy}
									type="button"
									onClick={() => setDraft((current) => ({ ...current, groupPolicy: policy }))}
									className={cn(
										"rounded-[6px] px-2.5 py-1 text-[11.5px] transition-colors",
										draft.groupPolicy === policy
											? "bg-card text-foreground shadow-sm"
											: "text-muted-foreground/70 hover:text-foreground",
									)}
								>
									{policy === "mention" ? "@ 才答" : "全答"}
								</button>
							))}
						</div>
					</div>
				</div>
				<div className="flex items-center justify-between gap-3 border-t border-border/50 px-4 py-2.5">
					<span className="text-[11px] text-muted-foreground/60">
						{detail.bindings.length > 0 ? `${detail.bindings.length} 个群已绑定会话` : "还没有群绑定会话"}
					</span>
					<Button size="sm" disabled={saving} onClick={() => void save()}>
						{saving ? "保存中…" : "保存并应用"}
					</Button>
				</div>
			</section>

			<section className="rounded-[12px] border border-border/60">
				<header className="border-b border-border/50 px-4 py-2.5">
					<span className="text-[12.5px] font-medium">文档搜索的用户身份</span>
					<p className="mt-0.5 text-[11px] leading-4 text-muted-foreground/60">
						飞书只允许「以你本人身份」搜索云文档。把 user_access_token 贴进来（有 refresh_token 一并贴，过期会自动续期），
						之后新建的会话里 lark MCP 就会带上它。
					</p>
				</header>
				<div className="grid grid-cols-2 gap-3 px-4 py-3">
					<label className="flex flex-col gap-1">
						<span className="text-[11px] text-muted-foreground/70">user_access_token</span>
						<Input
							type="password"
							value={draft.larkUserToken}
							placeholder={detail.userToken.present ? "已保存，留空保持不变" : "u-…"}
							onChange={(event) => setDraft((current) => ({ ...current, larkUserToken: event.target.value }))}
						/>
					</label>
					<label className="flex flex-col gap-1">
						<span className="text-[11px] text-muted-foreground/70">refresh_token</span>
						<Input
							type="password"
							value={draft.larkRefreshToken}
							placeholder="可选，用于自动续期"
							onChange={(event) => setDraft((current) => ({ ...current, larkRefreshToken: event.target.value }))}
						/>
					</label>
				</div>
				<div className="grid grid-cols-2 gap-3 border-t border-border/50 px-4 py-3">
					<label className="col-span-2 flex flex-col gap-1">
						<span className="text-[11px] text-muted-foreground/70">重定向地址（开放平台里登记的同一个）</span>
						<Input
							value={draft.redirectUri}
							placeholder={`http://127.0.0.1:8787/api/v1/connectors/feishu/oauth/callback`}
							onChange={(event) => setDraft((current) => ({ ...current, redirectUri: event.target.value }))}
						/>
					</label>
					<div className="col-span-2 flex items-center gap-2">
						<Button size="sm" disabled={saving || draft.redirectUri.trim().length === 0} onClick={() => void authorize()}>
							用飞书授权（可扫码）
						</Button>
						<span className="text-[11px] leading-4 text-muted-foreground/55">
							浏览器里打开飞书登录页，扫码登录后会跳回本机完成授权；也可以继续手动粘贴 token。
						</span>
					</div>
				</div>
				<div className="flex items-center justify-between gap-3 border-t border-border/50 px-4 py-2.5">
					<span className={cn("text-[11px] tabular-nums", detail.userToken.expired ? "text-[var(--warning-text)]" : "text-muted-foreground/60")}>
						{!detail.userToken.present
							? "未配置：文档搜索会提示需要用户授权"
							: detail.userToken.expired
								? "已过期：等待 refresh_token 续期或重新粘贴"
								: `有效${detail.userToken.expiresAt ? `至 ${new Date(detail.userToken.expiresAt).toLocaleTimeString()}` : ""}`}
					</span>
					<span className="text-[11px] text-muted-foreground/45">与上面的保存按钮一起生效</span>
				</div>
			</section>

			<section className="rounded-[12px] border border-border/60">
				<header className="border-b border-border/50 px-4 py-2.5">
					<span className="text-[12.5px] font-medium">发一张测试卡片</span>
					<p className="mt-0.5 text-[11px] leading-4 text-muted-foreground/60">
						把机器人拉进群后，在这里填入 chat_id（群消息里 /status 也能看到），验证凭证与发消息权限。
					</p>
				</header>
				<div className="flex items-center gap-2 px-4 py-3">
					<Input value={testChat} placeholder="oc_…" onChange={(event) => setTestChat(event.target.value)} />
					<Button size="sm" disabled={saving || testChat.trim().length === 0} onClick={() => void sendTest()}>
						发送
					</Button>
				</div>
			</section>

			{detail.bindings.length > 0 ? (
				<section className="rounded-[12px] border border-border/60">
					<header className="border-b border-border/50 px-4 py-2.5">
						<span className="text-[12.5px] font-medium">会话绑定</span>
					</header>
					<div className="divide-y divide-border/40">
						{detail.bindings.map((binding) => (
							<div key={binding.bindingKey} className="flex items-center justify-between gap-3 px-4 py-2.5">
								<div className="min-w-0">
									<p className="truncate text-[12.5px]">{binding.chatName ?? binding.chatId}</p>
									<p className="truncate font-mono text-[10.5px] text-muted-foreground/55">
										{binding.chatId}
										{binding.threadId ? ` · thread ${binding.threadId}` : ""} · 会话 {binding.sessionId.slice(0, 8)}
									</p>
								</div>
								<div className="flex shrink-0 items-center gap-3 text-[11px] tabular-nums text-muted-foreground/60">
									<span>{binding.messages} 条</span>
									<span>{binding.running ? "运行中" : "空闲"}</span>
								</div>
							</div>
						))}
					</div>
				</section>
			) : null}

			{detail.log.length > 0 ? (
				<section className="rounded-[12px] border border-border/60">
					<header className="border-b border-border/50 px-4 py-2.5">
						<span className="text-[12.5px] font-medium">最近事件</span>
					</header>
					<div className="max-h-[220px] overflow-y-auto px-4 py-2">
						{[...detail.log].reverse().map((entry, index) => (
							<p key={`${entry.at}-${index}`} className={cn("py-0.5 font-mono text-[10.5px] leading-4", LOG_TONE[entry.level])}>
								{new Date(entry.at).toLocaleTimeString()} {entry.text}
							</p>
						))}
					</div>
				</section>
			) : null}
		</div>
	);
}

function replyPolicyText(policy: FeishuConfig["groupPolicy"]): string {
	return policy === "mention" ? "群里只有 @ 机器人的消息才会被处理" : "群里所有消息都会被处理（慎用）";
}

function SwitchRow({
	label,
	detail,
	checked,
	onChange,
}: {
	label: string;
	detail: string;
	checked: boolean;
	onChange: (next: boolean) => void;
}) {
	return (
		<div className="flex items-center justify-between gap-4 py-1">
			<div>
				<p className="text-[12.5px]">{label}</p>
				<p className="mt-0.5 text-[11px] leading-4 text-muted-foreground/60">{detail}</p>
			</div>
			<Switch size="sm" checked={checked} onCheckedChange={onChange} aria-label={label} />
		</div>
	);
}
