// The extensions tab: what the open session loaded, grouped by where it came from.
//
// Read-only on purpose. An extension is code the kernel loads at session start, so
// the page reports that load (names, what each registered, what the loader
// complained about) and offers the same one action the MCP and skills pages offer:
// reload the idle sessions after installing or editing something.
import { ChevronDown, RefreshCw, ShieldAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type {
	ExtensionDiagnostic,
	ExtensionInfo,
	ExtensionKind,
	ExtensionsResponse,
} from "../../contract/extensions.ts";
import { fetchExtensions, reloadSessions, toggleExtension } from "../api.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { Button } from "../ui/components/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/components/popover.tsx";
import { Switch } from "../ui/components/switch.tsx";

const KIND_LABELS: Record<ExtensionKind, string> = {
	package: "已安装的包",
	local: "本地扩展",
	host: "Milo 自带",
	builtin: "pi 内置",
};

const SCOPE_LABELS: Record<ExtensionInfo["scope"], string> = {
	user: "全局",
	project: "项目",
	temporary: "临时",
};

/** Tool names a popover shows before it summarizes; a package can register dozens. */
const MAX_TOOL_NAMES = 24;

export function ExtensionsView({ active }: { active: boolean }) {
	const [data, setData] = useState<ExtensionsResponse | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [reloading, setReloading] = useState(false);
	const [saving, setSaving] = useState<string | null>(null);
	const sessionId = useStore((state) => state.sessionId);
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
			const next = await fetchExtensions();
			if (version.current !== token || !mounted.current) return;
			setData(next);
			setError(null);
		} catch (cause) {
			if (version.current !== token || !mounted.current) return;
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	// Extensions belong to a session, so a new session means a new list.
	useEffect(() => {
		if (active) void refresh();
	}, [active, sessionId]);

	const reload = async (): Promise<void> => {
		setReloading(true);
		setError(null);
		try {
			const result = await reloadSessions();
			if (!mounted.current) return;
			if (result.busy.length > 0) {
				setError(`${result.busy.length} 个会话正在运行，下一次运行前不会重新加载扩展。`);
			}
			await refresh();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			if (mounted.current) setReloading(false);
		}
	};

	/** Flip one extension, then let the idle sessions pick the new setting up. */
	const setEnabled = async (extension: ExtensionInfo, enabled: boolean): Promise<void> => {
		setSaving(rowKey(extension));
		setError(null);
		try {
			const next = await toggleExtension({
				enabled,
				kind: extension.kind,
				scope: extension.scope,
				source: extension.source,
				path: extension.path,
				name: extension.name,
			});
			if (!mounted.current) return;
			setData(next);
			const result = await reloadSessions();
			if (mounted.current && result.busy.length > 0) {
				setError(`${result.busy.length} 个会话正在运行，下一次运行前不会重新加载扩展。`);
			}
		} catch (cause) {
			if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			if (mounted.current) setSaving(null);
		}
	};

	const extensions = data?.extensions ?? [];
	const diagnostics = data?.diagnostics ?? [];
	const groups = groupByKind(extensions);

	return (
		<div className="space-y-5">
			<div className="flex items-center justify-between gap-3">
				<p className="text-[11.5px] leading-5 text-muted-foreground/60">
					{data?.mode === "declaration"
						? "没有打开的会话，这里列的是设置与目录解析出的扩展（只解析、不运行）。打开会话后可看到每个扩展注册的工具。"
						: "按当前会话实际加载的结果列出，含每个扩展注册的工具。开关会写入 settings.json，并让空闲会话重新加载。"}
				</p>
				<Button type="button" size="sm" variant="outline" onClick={() => void reload()} disabled={reloading}>
					<RefreshCw className={cn(reloading && "animate-spin")} />
					重新读取
				</Button>
			</div>

			{extensions.length === 0 ? (
				<p className="rounded-[12px] border border-dashed border-border/70 px-3 py-9 text-center text-[12px] leading-5 text-muted-foreground/55">
					{data?.mode === "declaration"
						? "设置和自动发现里都没有扩展。装一个包，或把 .ts 文件放进扩展目录。"
						: "这个会话没有加载任何扩展。"}
				</p>
			) : null}

			{groups.map((group) => (
				<section key={group.kind} className="space-y-1.5">
					<div className="flex items-baseline gap-2 px-1">
						<h3 className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground/50">
							{KIND_LABELS[group.kind]}
						</h3>
						<span className="text-[10.5px] text-muted-foreground/40">{group.extensions.length}</span>
					</div>
					<div className="overflow-hidden rounded-[12px] border border-border/70">
						{group.extensions.map((extension, index) => (
							<div key={`${extension.kind}-${extension.name}-${extension.path}`} className={cn(index > 0 && "border-t border-border/60")}>
								<ExtensionRow extension={extension} saving={saving === rowKey(extension)} onToggle={setEnabled} />
							</div>
						))}
					</div>
				</section>
			))}

			{diagnostics.length > 0 ? <Diagnostics diagnostics={diagnostics} /> : null}

			{error ? <p className="text-[11.5px] leading-5 text-destructive-text">{error}</p> : null}
		</div>
	);
}

function groupByKind(extensions: ExtensionInfo[]): Array<{ kind: ExtensionKind; extensions: ExtensionInfo[] }> {
	const kinds: ExtensionKind[] = ["package", "local", "host", "builtin"];
	return kinds
		.map((kind) => ({ kind, extensions: extensions.filter((extension) => extension.kind === kind) }))
		.filter((group) => group.extensions.length > 0);
}

/** What a row says before it is opened: how much it registered, and whether it is reachable. */
function rowMeta(extension: ExtensionInfo): string {
	const parts: string[] = [];
	if (extension.tools.length > 0) parts.push(`${extension.tools.length} 个工具`);
	if (extension.commands.length > 0) parts.push(`${extension.commands.length} 个命令`);
	if (parts.length === 0) parts.push("无工具");
	if (extension.hidden) parts.push("已隐藏");
	return parts.join(" · ");
}

function rowKey(extension: ExtensionInfo): string {
	return `${extension.kind}|${extension.scope}|${extension.path || extension.source || extension.name}`;
}

function ExtensionRow({
	extension,
	saving,
	onToggle,
}: {
	extension: ExtensionInfo;
	saving: boolean;
	onToggle: (extension: ExtensionInfo, enabled: boolean) => Promise<void>;
}) {
	const shownTools = extension.tools.slice(0, MAX_TOOL_NAMES);
	const rest = extension.tools.length - shownTools.length;

	return (
		<Popover>
			<div
				className={cn(
					"group/row flex w-full items-center gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-secondary/25",
					!extension.enabled && "opacity-60",
				)}
			>
				<PopoverTrigger asChild>
					<button
						type="button"
						className="min-w-0 flex-1 text-left data-[state=open]:outline-none"
					>
					<span className="block min-w-0">
						<span className="flex items-center gap-2">
							<span
								className={cn(
									"truncate text-[13px] font-medium tracking-[-0.01em]",
									extension.hidden && "text-muted-foreground/60",
								)}
							>
								{extension.name}
							</span>
							<span className="shrink-0 text-[10.5px] leading-4 text-muted-foreground/55">
								{[SCOPE_LABELS[extension.scope], rowMeta(extension)].join(" · ")}
							</span>
						</span>
						<span className="mt-px block truncate font-mono text-[10.5px] leading-4 text-muted-foreground/45">
							{extension.kind === "package" ? extension.source : extension.path || KIND_LABELS[extension.kind]}
						</span>
					</span>
					</button>
				</PopoverTrigger>
				<Switch
					size="sm"
					aria-label={`${extension.enabled ? "停用" : "启用"} ${extension.name}`}
					checked={extension.enabled}
					disabled={extension.toggle === "none" || saving}
					onCheckedChange={(enabled) => void onToggle(extension, enabled)}
				/>
				<ChevronDown className="size-3.5 shrink-0 text-muted-foreground/40 transition-transform group-data-[state=open]/row:rotate-180" />
			</div>
			<PopoverContent align="end" sideOffset={6} className="w-[min(460px,calc(100vw-48px))] space-y-3 p-3.5">
				<div className="space-y-1">
					<div className="flex items-baseline gap-2">
						<span className="text-[12.5px] font-medium">{extension.name}</span>
						<span className="text-[10.5px] text-muted-foreground/55">{KIND_LABELS[extension.kind]}</span>
					</div>
					{extension.path ? (
						<p className="break-all font-mono text-[10.5px] leading-4 text-muted-foreground/70">
							{extension.path}
						</p>
					) : (
						<p className="text-[10.5px] leading-4 text-muted-foreground/70">{extension.name}</p>
					)}
				</div>

				<div className="space-y-1.5 text-[10.5px] leading-4 text-muted-foreground/60">
					<div className="flex gap-2">
						<span className="w-12 shrink-0 text-muted-foreground/45">范围</span>
						<span>{SCOPE_LABELS[extension.scope]}</span>
					</div>
					<div className="flex gap-2">
						<span className="w-12 shrink-0 text-muted-foreground/45">来源</span>
						<span className="break-all">{extension.source || KIND_LABELS[extension.kind]}</span>
					</div>
					<div className="flex gap-2">
						<span className="w-12 shrink-0 text-muted-foreground/45">工具</span>
						<span className="min-w-0 flex-1">
							{shownTools.length === 0 ? (
								<span className="text-muted-foreground/45">没有注册工具</span>
							) : (
								<span className="flex flex-wrap gap-1">
									{shownTools.map((tool) => (
										<span
											key={tool}
											className="rounded-[5px] bg-secondary px-1.5 py-px font-mono text-[10px] text-foreground/75"
										>
											{tool}
										</span>
									))}
									{rest > 0 ? (
										<span className="text-[10px] text-muted-foreground/45">等 {extension.tools.length} 个</span>
									) : null}
								</span>
							)}
						</span>
					</div>
					{extension.commands.length > 0 ? (
						<div className="flex gap-2">
							<span className="w-12 shrink-0 text-muted-foreground/45">命令</span>
							<span className="min-w-0 flex-1 font-mono text-[10.5px] text-foreground/75">
								{extension.commands.map((command) => `/${command}`).join("  ")}
							</span>
						</div>
					) : null}
					{extension.toggle === "none" ? (
						<>
							<div className="flex gap-2">
								<span className="w-12 shrink-0 text-muted-foreground/45">开关</span>
								<span>
									{extension.kind === "host"
										? "Milo 自带的扩展，代码写死在宿主里。"
										: extension.scope === "temporary"
											? "本次运行临时加载（-e），改设置对它无效。"
											: "这个来源没有可写的过滤项。"}
								</span>
							</div>
						</>
					) : null}
					{extension.hidden ? (
						<div className="flex gap-2">
							<span className="w-12 shrink-0 text-muted-foreground/45">状态</span>
							<span>已隐藏：注册了但模型与工具都到不了，通常是被另一个扩展接管。</span>
						</div>
					) : null}
				</div>
			</PopoverContent>
		</Popover>
	);
}

/** Load failures and warnings: the reason a plugin you installed is not doing anything. */
function Diagnostics({ diagnostics }: { diagnostics: ExtensionDiagnostic[] }) {
	return (
		<div className="flex items-start gap-2 rounded-[12px] bg-amber-500/10 px-3 py-2">
			<ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-amber-700 dark:text-amber-300" />
			<div className="min-w-0 space-y-1 text-[11.5px] leading-5 text-amber-700 dark:text-amber-300">
				{diagnostics.map((diagnostic, index) => (
					<div key={`${diagnostic.message}-${index}`}>
						<span>{diagnostic.message}</span>
						{diagnostic.path ? (
							<span className="block break-all font-mono text-[10.5px] opacity-70">{diagnostic.path}</span>
						) : null}
					</div>
				))}
			</div>
		</div>
	);
}
