// The MCP page: the servers a session loads, one row each, with an inline editor.
//
// A row is the unit of work — test it, read its tools, change it, sign in to it,
// delete it — instead of a list and a separate detail pane: the island is wide
// enough for one column and quiet enough that a second column would only add
// chrome. Saving writes `mcp.json` and then reloads the open sessions, because a
// server that only exists after a restart is a server the user thinks is broken.
//
// The row stays one line plus an optional description: the transport, its command
// and every tool name live one click away, since none of them are what you scan for.
import { ChevronDown, Globe, Link2, Loader2, Pencil, Play, Plus, ShieldAlert, Terminal, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type {
	McpExposure,
	McpLoginResult,
	McpProbeResponse,
	McpServer,
	McpServerInput,
	McpServerPatch,
	McpSettingsResponse,
	McpTransport,
} from "../../contract/mcp.ts";
import {
	addMcpServer,
	cancelMcpLogin,
	fetchMcpLogin,
	fetchMcpSettings,
	reloadSessions,
	removeMcpServer,
	startMcpLogin,
	submitMcpRedirect,
	testMcpServer,
	updateMcpServer,
} from "../api.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { Button } from "../ui/components/button.tsx";
import { Input } from "../ui/components/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/components/popover.tsx";
import { Segmented } from "../ui/components/segmented.tsx";
import { Switch } from "../ui/components/switch.tsx";
import { Textarea } from "../ui/components/textarea.tsx";

const EXPOSURES: ReadonlyArray<{ value: McpExposure; label: string; detail: string }> = [
	{ value: "codemode", label: "脚本调用", detail: "工具不声明给模型，由 codemode 脚本调用。默认，最省上下文。" },
	{ value: "deferred", label: "按需加载", detail: "先不声明，模型用 tool_search 加载后直接调用。" },
	{ value: "direct", label: "直接声明", detail: "像内建工具一样声明给模型；工具很多时会占掉大量上下文。" },
	{ value: "hidden", label: "隐藏", detail: "注册但不可调用，用来临时停掉某个服务器的工具。" },
];

/** How often the page checks a sign-in that is waiting for the browser. */
const LOGIN_POLL_MS = 1000;

type Draft = {
	name: string;
	scope: "global" | "project";
	transport: McpTransport;
	command: string;
	args: string;
	env: string;
	cwd: string;
	url: string;
	headers: string;
	enabled: boolean;
	exposure: McpExposure;
	description: string;
};

function draftFrom(server: McpServer): Draft {
	return {
		name: server.name,
		scope: server.scope,
		transport: server.transport,
		command: server.command ?? "",
		args: (server.args ?? []).join("\n"),
		env: pairsToText(server.env),
		cwd: server.cwd ?? "",
		url: server.url ?? "",
		headers: pairsToText(server.headers),
		enabled: server.enabled,
		exposure: server.exposure,
		description: server.description ?? "",
	};
}

function emptyDraft(scope: "global" | "project"): Draft {
	return {
		name: "",
		scope,
		transport: "stdio",
		command: "npx",
		args: "-y\n@modelcontextprotocol/server-filesystem\n.",
		env: "",
		cwd: "",
		url: "",
		headers: "",
		enabled: true,
		exposure: "codemode",
		description: "",
	};
}

/** `KEY=VALUE` per line, the way both `env` and `headers` are edited. */
function pairsToText(pairs: Record<string, string> | undefined): string {
	if (!pairs) return "";
	return Object.entries(pairs)
		.map(([key, value]) => `${key}=${value}`)
		.join("\n");
}

function textToPairs(text: string): Record<string, string> | undefined {
	const pairs: Record<string, string> = {};
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (trimmed.length === 0) continue;
		const index = trimmed.indexOf("=");
		if (index <= 0) throw new Error(`这一行不是 KEY=VALUE：${trimmed}`);
		pairs[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
	}
	return Object.keys(pairs).length === 0 ? undefined : pairs;
}

function inputFrom(draft: Draft): McpServerInput {
	const shared = {
		name: draft.name.trim(),
		scope: draft.scope,
		transport: draft.transport,
		enabled: draft.enabled,
		exposure: draft.exposure,
		...(draft.description.trim() ? { description: draft.description.trim() } : {}),
	};
	if (draft.transport === "http") {
		const headers = textToPairs(draft.headers);
		return { ...shared, url: draft.url.trim(), ...(headers ? { headers } : {}) };
	}
	const args = draft.args
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
	const env = textToPairs(draft.env);
	return {
		...shared,
		command: draft.command.trim(),
		...(args.length > 0 ? { args } : {}),
		...(env ? { env } : {}),
		...(draft.cwd.trim() ? { cwd: draft.cwd.trim() } : {}),
	};
}

/**
 * The fields a PATCH may carry: everything the form edits, minus the identity and
 * the target file. Listed rather than spread off the input so adding a form field
 * cannot silently start being sent as part of an update that does not mean it.
 */
function patchFrom(input: McpServerInput): McpServerPatch {
	return {
		transport: input.transport,
		command: input.command,
		args: input.args,
		env: input.env,
		cwd: input.cwd,
		url: input.url,
		headers: input.headers,
		enabled: input.enabled,
		exposure: input.exposure,
		description: input.description,
	};
}

/** OAuth applies to HTTP servers without an `Authorization` header, as in the kernel. */
function usesOAuth(server: McpServer): boolean {
	if (server.transport !== "http") return false;
	return !Object.keys(server.headers ?? {}).some((header) => header.toLowerCase() === "authorization");
}

export function McpSettings({ active }: { active: boolean }) {
	const [data, setData] = useState<McpSettingsResponse | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [editing, setEditing] = useState<string | null>(null);
	const [draft, setDraft] = useState<Draft>(() => emptyDraft("global"));
	const [saving, setSaving] = useState(false);
	const [probe, setProbe] = useState<Record<string, McpProbeResponse>>({});
	const [testing, setTesting] = useState<string | null>(null);
	const [removing, setRemoving] = useState<string | null>(null);

	const [applied, setApplied] = useState<string | null>(null);
	const login = useLogin(active);
	const mcpVersion = useStore((state) => state.mcpVersion);
	const version = useRef(0);
	const mounted = useRef(true);

	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);

	const refresh = async (): Promise<void> => {
		const token = ++version.current;
		try {
			const next = await fetchMcpSettings();
			if (version.current !== token) return;
			setData(next);
			setError(null);
		} catch (cause) {
			if (version.current !== token) return;
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	useEffect(() => {
		if (active) void refresh();
	}, [active, mcpVersion]);

	const servers = data?.servers ?? [];
	const projectTrusted = data?.project.trusted ?? false;

	const startNew = (): void => {
		setEditing("new");
		setDraft(emptyDraft(projectTrusted ? "project" : "global"));
		setError(null);
	};

	const startEdit = (server: McpServer): void => {
		setEditing(server.name);
		setDraft(draftFrom(server));
		setError(null);
	};

	/** Applies the change to the open sessions; the hint says when that was skipped. */
	const applyToSessions = async (): Promise<void> => {
		try {
			const result = await reloadSessions();
			setApplied(
				result.busy.length === 0
					? `已应用到 ${result.reloaded} 个会话。`
					: `${result.reloaded} 个会话已更新；${result.busy.length} 个正在运行，下一次运行前不会应用。`,
			);
			// Feedback, not a sentence to keep: it goes away by itself.
			window.setTimeout(() => {
				if (mounted.current) setApplied(null);
			}, 6000);
			// A reloaded session connects its servers in the background, so the tool
			// list arrives a moment after the reload returns.
			await refreshTools();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	/** Re-reads until every enabled server has registered its tools, or gives up. */
	const refreshTools = async (): Promise<void> => {
		for (let attempt = 0; attempt < 4; attempt += 1) {
			await new Promise((resolve) => setTimeout(resolve, 700));
			if (!mounted.current) return;
			let next: McpSettingsResponse;
			try {
				next = await fetchMcpSettings();
			} catch {
				return;
			}
			if (!mounted.current) return;
			setData(next);
			if (!next.servers.some((server) => server.enabled && server.tools.length === 0)) return;
		}
	};

	const save = async (): Promise<void> => {
		if (saving) return;
		setSaving(true);
		setError(null);
		try {
			const input = inputFrom(draft);
			const savedName = editing === "new" ? input.name : (editing ?? input.name);
			const next =
				editing === "new"
					? await addMcpServer(input)
					: await updateMcpServer(savedName, patchFrom(input));
			setData(next);
			setEditing(null);
			// The old probe result described the old config; it is no longer the truth.
			setProbe((current) => Object.fromEntries(Object.entries(current).filter(([name]) => name !== savedName)));
			await applyToSessions();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setSaving(false);
		}
	};

	const toggleEnabled = async (server: McpServer, enabled: boolean): Promise<void> => {
		try {
			setData(await updateMcpServer(server.name, { enabled }));
			void applyToSessions();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	const runTest = async (server: McpServer): Promise<void> => {
		setTesting(server.name);
		setError(null);
		try {
			const result = await testMcpServer(server.name);
			setProbe((current) => ({ ...current, [server.name]: result }));
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setTesting(null);
		}
	};

	const remove = async (server: McpServer): Promise<void> => {
		if (removing !== server.name) {
			setRemoving(server.name);
			return;
		}
		setRemoving(null);
		try {
			setData(await removeMcpServer(server.name));
			void applyToSessions();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	return (
		<div className="space-y-5">
			<div className="flex justify-end">
				<Button type="button" size="sm" variant="outline" onClick={startNew}>
					<Plus />
					添加服务器
				</Button>
			</div>

			{/* A project file that is not trusted is silently ignored by sessions, so say it. */}
			{data && data.project.exists && !data.project.trusted ? (
				<div className="flex items-start gap-2 rounded-[12px] bg-amber-500/10 px-3 py-2 text-[11.5px] leading-5 text-amber-700 dark:text-amber-300">
					<ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
					<span>
						这个项目还没被信任，<code className="font-mono text-[11px]">{data.project.path}</code>{" "}
						里的服务器不会被加载，也不能在这里修改。先信任项目（会话顶部的提示条）再回来。
					</span>
				</div>
			) : null}

			{data?.errors.length ? (
				<div className="rounded-[12px] bg-destructive/10 px-3 py-2 text-[11.5px] leading-5 text-destructive-text">
					{data.errors.map((message) => (
						<p key={message} className="font-mono text-[11px] leading-5">
							{message}
						</p>
					))}
				</div>
			) : null}

			{editing === "new" ? (
				<Editor
					draft={draft}
					onChange={setDraft}
					isNew
					projectTrusted={projectTrusted}
					saving={saving}
					onSave={() => void save()}
					onCancel={() => setEditing(null)}
				/>
			) : null}

			{servers.length === 0 && editing === null ? (
				<p className="rounded-[12px] border border-dashed border-border/70 px-3 py-9 text-center text-[12px] leading-5 text-muted-foreground/55">
					还没有 MCP 服务器。
				</p>
			) : null}

			{servers.length > 0 ? (
				<div className="overflow-hidden rounded-[12px] border border-border/70">
					{servers.map((server, index) => {
						const result = probe[server.name];
						return (
							<div key={server.name} className={cn(index > 0 && "border-t border-border/60")}>
								<div className="group/row flex items-center gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-secondary/25">
									<div className="min-w-0 flex-1">
										<div className="flex items-center gap-2">
											{/* Transport at a glance: the command itself is one click away. */}
											{server.transport === "http" ? (
												<Globe className="size-3.5 shrink-0 text-muted-foreground/50" aria-label="HTTP" />
											) : (
												<Terminal className="size-3.5 shrink-0 text-muted-foreground/50" aria-label="本地进程" />
											)}
											<span
												className={cn(
													"truncate text-[13px] font-medium tracking-[-0.01em]",
													!server.enabled && "text-muted-foreground/60",
												)}
											>
												{server.name}
											</span>
											<span className="shrink-0 text-[10.5px] leading-4 text-muted-foreground/55">
												{[
													server.scope === "project" ? "项目" : null,
													server.override ? "项目覆盖" : null,
													server.exposure === "codemode"
														? null
														: (EXPOSURES.find((item) => item.value === server.exposure)?.label ?? server.exposure),
												]
													.filter((part) => part !== null)
													.join(" · ")}
											</span>
										</div>
										{server.description ? (
											<p className="mt-px truncate text-[11px] leading-4 text-muted-foreground/60">
												{server.description}
											</p>
										) : null}
										{result ? (
											<p
												className={cn(
													"mt-px truncate text-[10.5px] leading-4",
													result.kind === "ok"
														? "text-muted-foreground/55"
														: result.kind === "needs-auth"
															? "text-amber-700 dark:text-amber-400"
															: "text-destructive-text",
												)}
											>
												{result.kind === "ok"
													? `已连接 · ${result.tools.length} 个工具${result.resources ? " · 有资源" : ""} · ${Math.round(result.durationMs / 100) / 10} 秒`
													: (result.message ?? "连接失败")}
											</p>
										) : null}
									</div>

									<ToolsTrigger server={server} />

									<Switch
										size="sm"
										checked={server.enabled}
										aria-label={`启用 ${server.name}`}
										onCheckedChange={(enabled) => void toggleEnabled(server, enabled)}
									/>
									<div
										className={cn(
											"flex items-center gap-0.5 transition-opacity",
											removing === server.name
												? "opacity-100"
												: "opacity-0 focus-within:opacity-100 group-hover/row:opacity-100",
										)}
									>
										<RowAction
											label="测试连接"
											onClick={() => void runTest(server)}
											busy={testing === server.name}
										>
											<Play className="size-3" />
										</RowAction>
										{usesOAuth(server) ? (
											<RowAction
												label="登录"
												onClick={() => void login.start(server.name)}
												busy={login.name === server.name && login.status === "pending"}
											>
												<Link2 className="size-3" />
											</RowAction>
										) : null}
										<RowAction label="编辑" onClick={() => startEdit(server)}>
											<Pencil className="size-3" />
										</RowAction>
										<RowAction
											label={removing === server.name ? "确认删除" : "删除"}
											onClick={() => void remove(server)}
											danger={removing === server.name}
										>
											<Trash2 className="size-3" />
										</RowAction>
									</div>
								</div>

								{login.name === server.name && login.status !== "idle" ? (
									<div className="bg-secondary/30 px-3 py-2 text-[11.5px] leading-5">
										<LoginLine login={login} server={server} />
									</div>
								) : null}

								{editing === server.name ? (
									<div className="border-t border-border/50 bg-secondary/20 px-3 py-3">
										<Editor
											draft={draft}
											onChange={setDraft}
											projectTrusted={projectTrusted}
											override={server.override}
											saving={saving}
											onSave={() => void save()}
											onCancel={() => setEditing(null)}
										/>
									</div>
								) : null}
							</div>
						);
					})}
				</div>
			) : null}

			{error ? <p className="text-[11.5px] leading-5 text-destructive-text">{error}</p> : null}
			{applied ? <p className="text-[11px] leading-5 text-muted-foreground/70">{applied}</p> : null}
		</div>
	);
}

function RowAction({
	label,
	onClick,
	busy,
	danger,
	children,
}: {
	label: string;
	onClick: () => void;
	busy?: boolean;
	danger?: boolean;
	children: ReactNode;
}) {
	return (
		<button
			type="button"
			aria-label={label}
			title={label}
			onClick={onClick}
			className={cn(
				"grid size-6 shrink-0 place-items-center rounded-[6px] transition-colors",
				danger
					? "bg-destructive text-destructive-foreground"
					: "text-muted-foreground/60 hover:bg-secondary hover:text-foreground",
			)}
		>
			{busy ? <Loader2 className="size-3 animate-spin" /> : children}
		</button>
	);
}

/** The tool count; opens the list with each tool's own description. */
function ToolsTrigger({ server }: { server: McpServer }) {
	if (server.tools.length === 0) {
		return (
			<span className="shrink-0 px-1.5 text-[10.5px] text-muted-foreground/40">
				{server.enabled ? "未连接" : "已停用"}
			</span>
		);
	}
	return (
		<Popover>
			<PopoverTrigger asChild>
				<button
					type="button"
					className="group/tools inline-flex h-[26px] shrink-0 items-center gap-1 rounded-[7px] border border-border/60 px-2 text-[11px] tabular-nums text-muted-foreground/80 transition-colors hover:bg-secondary/60 hover:text-foreground data-[state=open]:bg-secondary data-[state=open]:text-foreground"
				>
					{server.tools.length} 个工具
					<ChevronDown className="size-3 opacity-50 transition-transform group-data-[state=open]/tools:rotate-180" />
				</button>
			</PopoverTrigger>
			<PopoverContent align="end" sideOffset={6} className="w-[min(380px,calc(100vw-48px))] p-0">
				<div className="flex items-baseline justify-between gap-2 px-3 pb-1.5 pt-2.5">
					<span className="truncate text-[12px] font-medium">{server.name}</span>
					<span className="shrink-0 text-[10.5px] text-muted-foreground/50">
						{server.tools.length} 个工具 ·{" "}
						{EXPOSURES.find((item) => item.value === server.exposure)?.label ?? server.exposure}
					</span>
				</div>
				<div className="max-h-[min(54vh,360px)] overflow-y-auto px-1.5 pb-1.5">
					{server.tools.map((tool) => (
						<div key={tool.name} className="rounded-[8px] px-1.5 py-1.5 transition-colors hover:bg-secondary/60">
							<div className="font-mono text-[11px] leading-4 text-foreground/85">{tool.name}</div>
							{tool.description ? (
								<p className="mt-0.5 line-clamp-3 text-[11px] leading-[16px] text-muted-foreground/65">
									{tool.description}
								</p>
							) : null}
						</div>
					))}
				</div>
			</PopoverContent>
		</Popover>
	);
}

function Editor({
	draft,
	onChange,
	isNew = false,
	override = false,
	projectTrusted,
	saving,
	onSave,
	onCancel,
}: {
	draft: Draft;
	onChange: (next: Draft) => void;
	isNew?: boolean;
	/** A project override cannot carry a transport: the global entry owns it. */
	override?: boolean;
	projectTrusted: boolean;
	saving: boolean;
	onSave: () => void;
	onCancel: () => void;
}) {
	const patch = (next: Partial<Draft>): void => onChange({ ...draft, ...next });
	const exposure = useMemo(() => EXPOSURES.find((item) => item.value === draft.exposure), [draft.exposure]);
	const canSave = draft.name.trim().length > 0 && (draft.transport === "http" ? draft.url.trim() : draft.command.trim());

	return (
		<div className={cn("space-y-3", isNew && "rounded-[12px] border border-border/70 p-3")}>
			<div className="grid gap-3 sm:grid-cols-2">
				<label className="block">
					<span className="mb-1 block text-[11px] text-muted-foreground">名字</span>
					<Input
						value={draft.name}
						disabled={!isNew}
						onChange={(event) => patch({ name: event.target.value })}
						placeholder="filesystem"
						className="font-mono text-[12px]"
					/>
				</label>
				<label className="block">
					<span className="mb-1 block text-[11px] text-muted-foreground">写到哪里</span>
					<Segmented
						aria-label="配置范围"
						value={draft.scope}
						onChange={(scope) => patch({ scope })}
						options={[
							{ value: "global", label: "全局" },
							{ value: "project", label: "本项目" },
						]}
					/>
					{isNew && draft.scope === "project" && !projectTrusted ? (
						<span className="mt-1 block text-[10.5px] leading-4 text-amber-700 dark:text-amber-400">
							项目未受信任，项目级配置不会加载。
						</span>
					) : null}
				</label>
			</div>

			<div>
				<span className="mb-1 block text-[11px] text-muted-foreground">传输方式</span>
				<Segmented
					aria-label="传输方式"
					value={draft.transport}
					onChange={(transport) => patch({ transport })}
					options={[
						{ value: "stdio", label: "本地进程" },
						{ value: "http", label: "HTTP" },
					]}
				/>
				{override ? (
					<span className="mt-1 block text-[10.5px] leading-4 text-muted-foreground/70">
						这是一个项目覆盖项：只能改启用状态和暴露方式，命令与 URL 来自全局配置。
					</span>
				) : null}
			</div>

			{draft.transport === "stdio" ? (
				<div className="space-y-2">
					<label className="block">
						<span className="mb-1 block text-[11px] text-muted-foreground">启动命令</span>
						<Input
							value={draft.command}
							disabled={override}
							onChange={(event) => patch({ command: event.target.value })}
							placeholder="npx"
							className="font-mono text-[12px]"
						/>
					</label>
					<label className="block">
						<span className="mb-1 block text-[11px] text-muted-foreground">
							参数（一行一个，不要加引号）
						</span>
						<Textarea
							value={draft.args}
							disabled={override}
							onChange={(event) => patch({ args: event.target.value })}
							rows={3}
							placeholder={"-y\n@modelcontextprotocol/server-filesystem\n."}
							className="font-mono text-[12px]"
						/>
					</label>
					<div className="grid gap-2 sm:grid-cols-2">
						<label className="block">
							<span className="mb-1 block text-[11px] text-muted-foreground">
								环境变量（KEY=VALUE，一行一个）
							</span>
							<Textarea
								value={draft.env}
								disabled={override}
								onChange={(event) => patch({ env: event.target.value })}
								rows={2}
								placeholder="TOKEN=${TOKEN}"
								className="font-mono text-[12px]"
							/>
						</label>
						<label className="block">
							<span className="mb-1 block text-[11px] text-muted-foreground">启动目录（可选）</span>
							<Input
								value={draft.cwd}
								disabled={override}
								onChange={(event) => patch({ cwd: event.target.value })}
								placeholder="."
								className="font-mono text-[12px]"
							/>
						</label>
					</div>
				</div>
			) : (
				<div className="space-y-2">
					<label className="block">
						<span className="mb-1 block text-[11px] text-muted-foreground">URL</span>
						<Input
							value={draft.url}
							disabled={override}
							onChange={(event) => patch({ url: event.target.value })}
							placeholder="https://example.com/mcp"
							className="font-mono text-[12px]"
						/>
					</label>
					<label className="block">
						<span className="mb-1 block text-[11px] text-muted-foreground">
							请求头（KEY=VALUE，一行一个；没有 Authorization 头时会走 OAuth）
						</span>
						<Textarea
							value={draft.headers}
							disabled={override}
							onChange={(event) => patch({ headers: event.target.value })}
							rows={2}
							placeholder="Authorization=Bearer ${DOCS_TOKEN}"
							className="font-mono text-[12px]"
						/>
					</label>
				</div>
			)}

			<div className="flex items-center gap-3">
				<div className="flex items-center gap-2">
					<Switch
						size="sm"
						checked={draft.enabled}
						aria-label="启用"
						onCheckedChange={(enabled) => patch({ enabled })}
					/>
					<span className="text-[11.5px] text-muted-foreground">启用</span>
				</div>
				<label className="flex min-w-0 flex-1 items-center gap-2">
					<span className="shrink-0 text-[11.5px] text-muted-foreground">暴露</span>
					<select
						value={draft.exposure}
						onChange={(event) => patch({ exposure: event.target.value as McpExposure })}
						className="h-7 min-w-0 flex-1 rounded-[8px] border border-input bg-card/50 px-2 text-[12px] outline-none"
					>
						{EXPOSURES.map((item) => (
							<option key={item.value} value={item.value}>
								{item.label}
							</option>
						))}
					</select>
				</label>
			</div>
			{exposure ? <p className="text-[10.5px] leading-4 text-muted-foreground/70">{exposure.detail}</p> : null}

			<label className="block">
				<span className="mb-1 block text-[11px] text-muted-foreground">说明（可选，会写进项目上下文）</span>
				<Input
					value={draft.description}
					onChange={(event) => patch({ description: event.target.value })}
					placeholder="给这个服务器一句话说明它能做什么"
				/>
			</label>

			<div className="flex items-center justify-end gap-1.5">
				<Button type="button" size="sm" variant="ghost" onClick={onCancel}>
					取消
				</Button>
				<Button type="button" size="sm" disabled={!canSave || saving} onClick={onSave}>
					{saving ? <Loader2 className="animate-spin" /> : null}
					{isNew ? "添加" : "保存"}
				</Button>
			</div>
		</div>
	);
}

/** Polling, because the browser round-trip happens outside any request we hold. */
function useLogin(active: boolean) {
	const [id, setId] = useState<string | null>(null);
	const [name, setName] = useState<string | null>(null);
	const [status, setStatus] = useState<"idle" | "pending" | "signed-in" | "failed" | "cancelled">("idle");
	const [url, setUrl] = useState<string | null>(null);
	const [message, setMessage] = useState<string | null>(null);
	const [redirect, setRedirect] = useState("");
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (!active) return;
		if (id === null) return;
		if (status !== "pending") return;
		let cancelled = false;
		const timer = window.setInterval(() => {
			void fetchMcpLogin(id)
				.then((result: McpLoginResult) => {
					if (cancelled) return;
					if (result.authorizationUrl) setUrl(result.authorizationUrl);
					if (result.status === "pending") return;
					setStatus(result.status);
					setMessage(result.message ?? null);
					if (result.status === "signed-in") setUrl(null);
				})
				.catch(() => undefined);
		}, LOGIN_POLL_MS);
		return () => {
			cancelled = true;
			window.clearInterval(timer);
		};
	}, [active, id, status]);

	const start = async (serverName: string): Promise<void> => {
		setName(serverName);
		setStatus("pending");
		setUrl(null);
		setMessage(null);
		try {
			const response = await startMcpLogin(serverName);
			setId(response.loginId);
			if (response.authorizationUrl) setUrl(response.authorizationUrl);
		} catch (cause) {
			setStatus("failed");
			setMessage(cause instanceof Error ? cause.message : String(cause));
		}
	};

	const submit = async (): Promise<void> => {
		if (!id || redirect.trim().length === 0) return;
		try {
			await submitMcpRedirect(id, redirect.trim());
			setRedirect("");
		} catch (cause) {
			setMessage(cause instanceof Error ? cause.message : String(cause));
		}
	};

	const cancel = async (): Promise<void> => {
		if (!id) return;
		setBusy(true);
		try {
			await cancelMcpLogin(id);
			setStatus("cancelled");
		} finally {
			setBusy(false);
		}
	};

	return { id, name, status, url, message, redirect, setRedirect, busy, start, submit, cancel };
}

function LoginLine({
	login,
	server,
}: {
	login: ReturnType<typeof useLogin>;
	server: McpServer;
}) {
	if (login.status === "signed-in") {
		return <span className="text-success-text">已登录 {server.name}，下一次运行会带上凭据。</span>;
	}
	if (login.status === "failed" || login.status === "cancelled") {
		return (
			<span className="text-destructive-text">
				{login.message ?? "登录已取消"}
				<button
					type="button"
					onClick={() => void login.start(server.name)}
					className="ml-2 text-primary underline-offset-2 hover:underline"
				>
					重试
				</button>
			</span>
		);
	}
	return (
		<div className="space-y-1.5">
			<div className="flex items-center gap-1.5 text-muted-foreground">
				<Loader2 className="size-3 animate-spin" />
				正在等待浏览器完成授权…
				{login.url ? (
					<a href={login.url} target="_blank" rel="noreferrer" className="text-primary underline-offset-2 hover:underline">
						打开授权页面
					</a>
				) : null}
				<button
					type="button"
					disabled={login.busy}
					onClick={() => void login.cancel()}
					className="ml-auto inline-flex items-center gap-0.5 text-muted-foreground/70 hover:text-foreground"
				>
					<X className="size-3" />
					取消
				</button>
			</div>
			<div className="flex items-center gap-1.5">
				<Input
					value={login.redirect}
					onChange={(event) => login.setRedirect(event.target.value)}
					placeholder="浏览器打不开本机回调时，把地址栏里的完整 URL 粘到这里"
					className="font-mono text-[11px]"
				/>
				<Button type="button" size="sm" variant="outline" onClick={() => void login.submit()}>
					提交
				</Button>
			</div>
		</div>
	);
}
