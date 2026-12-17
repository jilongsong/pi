// The Node server: REST for commands, SSE for everything the agent emits.
// Single user, loopback only. No auth in this version.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { statSync } from "node:fs";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { parseBrowserContextPayload } from "agent-browser";
import {
	addProjectRequestSchema,
	approvalDecisionSchema,
	compactRequestSchema,
	createProviderRequestSchema,
	createSessionRequestSchema,
	editMessageRequestSchema,
	forkRequestSchema,
	fullAccessRequestSchema,
	importModelsRequestSchema,
	modelEditSchema,
	modelProviderPatchSchema,
	navigateRequestSchema,
	promptRequestSchema,
	providerApiKeyRequestSchema,
	removeProjectRequestSchema,
	renameRequestSchema,
	setModelRequestSchema,
	setThinkingRequestSchema,
	trustRequestSchema,
	updateProjectRequestSchema,
} from "../contract/api.ts";
import {
	automationInputSchema,
	automationPatchSchema,
	schedulePreviewRequestSchema,
} from "../contract/automations.ts";
import { workbenchCardRequestSchema, workbenchInputDecisionSchema } from "../contract/workbench.ts";
import {
	mcpServerInputSchema,
	mcpServerPatchSchema,
	redirectUrlRequestSchema,
} from "../contract/mcp.ts";
import type { UiEvent } from "../contract/events.ts";
import { mimeOf, resolveWorkspaceFile } from "./artifacts.ts";
import { AutomationRunner } from "./automation-runner.ts";
import { AutomationService } from "./automation-service.ts";
import { AutomationStore } from "./automation-store.ts";
import { AutomationScheduler } from "./scheduler.ts";
import { McpSettings } from "./mcp-settings.ts";
import { connectorToggleRequestSchema } from "../contract/connectors.ts";
import { extensionToggleSchema } from "../contract/extensions.ts";
import { Extensions } from "./extensions.ts";
import { Connectors } from "./connectors.ts";
import { callbackPage } from "./feishu/oauth.ts";
import { FeishuConnector } from "./feishu/connector.ts";
import { Skills } from "./skills.ts";
import { WorkbenchService } from "./workbench-service.ts";
import { WorkbenchStore } from "./workbench-store.ts";
import { SessionHost, type HostedSession } from "./session-host.ts";
import { suggestFor } from "./suggestions.ts";

// The desktop shell launches this process with ELECTRON_RUN_AS_NODE=1. Keeping it
// in our environment would make any worker the agent starts through
// process.execPath run as Node instead of Electron.
delete process.env.ELECTRON_RUN_AS_NODE;

const port = Number(process.env.MILO_WEB_PORT ?? 8787);
const cwd = process.env.MILO_WEB_CWD ?? process.cwd();

const host = new SessionHost();
await host.init(cwd);

// Automations: one store, one runner, one scheduler for the whole process. The
// scheduler is a single timer, so a sleeping laptop wakes it on the next tick
// rather than firing a backlog of interval callbacks.
const automationStore = new AutomationStore();
const automationRunner = new AutomationRunner(host, automationStore);
const scheduler = new AutomationScheduler({
	host,
	store: automationStore,
	runner: automationRunner,
	onChange: () => host.broadcastGlobal({ kind: "automation_changed", reason: "scheduler" }),
});
const automations = new AutomationService({
	host,
	store: automationStore,
	runner: automationRunner,
	scheduler,
	onChange: () => host.broadcastGlobal({ kind: "automation_changed", reason: "updated" }),
});
scheduler.start();

// MCP servers are files (`~/.milo/agent/mcp.json`, `<project>/.milo/mcp.json`) that
// a session reads when it starts, so the settings page edits the files and then
// asks the idle sessions to reload.
const mcp = new McpSettings({ host, onChange: () => host.broadcastGlobal({ kind: "mcp_changed" }) });

// Skills are files a session discovers when it starts, so the library reads the
// open session's loader and offers the same reload the MCP page does.
const skills = new Skills({ host });

// The workbench reads what the host already holds: projects, sessions, task
// contracts, pending approvals. It owns no state of its own.
const workbench = new WorkbenchService({ host, store: automationStore, cards: new WorkbenchStore() });

// Extensions are loaded when a session starts; the page reports that load.
const extensions = new Extensions({ host });

// The Feishu connector holds one long connection and one session per chat. It
// starts only when its own config says enabled, and never blocks the server.
const feishu = new FeishuConnector({ host });
void feishu.start();
const connectors = new Connectors({ feishu });

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

const webRoot = process.env.MILO_WEB_WEB_ROOT;

const app = new Hono();

// Loopback is not an authorization boundary: any page in a local browser can
// reach this port. A browser request is only honored when its Origin matches the
// Host it addressed. Non-browser clients send no Origin and keep working; they
// already run with this user's privileges, so they are not the threat here.
app.use("*", async (c, next) => {
	const origin = c.req.header("origin");
	if (origin && origin !== `http://${c.req.header("host") ?? ""}`) {
		return c.json({ error: "cross-origin request rejected" }, 403);
	}
	if (c.req.header("sec-fetch-site") === "cross-site") {
		return c.json({ error: "cross-site request rejected" }, 403);
	}
	// DNS rebinding: the packaged page is only ever served as 127.0.0.1.
	if (webRoot && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(c.req.header("host") ?? "")) {
		return c.json({ error: "unexpected host" }, 403);
	}
	await next();
});

async function currentSession(): Promise<HostedSession> {
	const id = host.currentId ?? host.lastSessionId;
	if (id) {
		try {
			return await host.open(id);
		} catch {
			// The current session was deleted or its file is gone; start fresh.
		}
	}
	return host.create();
}

// Session list and lifecycle -------------------------------------------------

app.get("/api/v1/sessions", async (c) => c.json(await host.list()));

// Projects: the directories the sidebar lists. The default decides where a new
// session goes when the page does not name one.
app.get("/api/v1/projects", async (c) => c.json(await host.projects()));

app.post("/api/v1/projects", async (c) => {
	const parsed = addProjectRequestSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		await host.addProject(parsed.data);
		return c.json(await host.projects());
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.patch("/api/v1/projects", async (c) => {
	const parsed = updateProjectRequestSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		await host.updateProject(parsed.data);
		return c.json(await host.projects());
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.delete("/api/v1/projects", async (c) => {
	const parsed = removeProjectRequestSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		await host.removeProject(parsed.data.path);
		return c.json(await host.projects());
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

// Kept for clients that only need the effective default directory.
app.get("/api/v1/workspace", (c) => c.json({ cwd: host.cwd, defaultPath: host.defaultPath }));

// Workbench ------------------------------------------------------------------

app.get("/api/v1/workbench/board", async (c) => c.json(await workbench.board()));

/** Write one project card; the registry decides which paths exist. */
app.post("/api/v1/workbench/projects", async (c) => {
	const parsed = workbenchCardRequestSchema.safeParse(await c.req.json());
	if (!parsed.success) return c.json({ error: "请求格式不对" }, 400);
	const projects = await host.projects();
	if (!projects.projects.some((project) => project.path === parsed.data.path)) {
		return c.json({ error: "这个目录不是已注册的项目" }, 404);
	}
	workbench.card(parsed.data.path, parsed.data.card);
	host.broadcastGlobal({ kind: "workbench_changed" });
	return c.json({ ok: true });
});

/** Answer a request from the workbench inbox; the session that asked decides. */
app.post("/api/v1/inputs/:id/decide", async (c) => {
	const parsed = workbenchInputDecisionSchema.safeParse(await c.req.json());
	if (!parsed.success) return c.json({ error: "请求格式不对" }, 400);
	const applied = host.decideInput(c.req.param("id"), parsed.data.decision);
	return applied ? c.json({ ok: true }) : c.json({ error: "这条请求已经处理或已超时" }, 404);
});

app.post("/api/v1/sessions", async (c) => {
	const parsed = createSessionRequestSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		return c.json((await host.create(parsed.data.projectPath)).snapshot(), 201);
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.get("/api/v1/sessions/:id", async (c) => {
	try {
		return c.json((await host.ensure(c.req.param("id"))).snapshot());
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

app.post("/api/v1/sessions/:id/open", async (c) => {
	try {
		return c.json((await host.open(c.req.param("id"))).snapshot());
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

app.delete("/api/v1/sessions/:id", async (c) => {
	try {
		const deleted = await host.delete(c.req.param("id"));
		return deleted ? c.json({ ok: true }) : c.json({ error: "Unknown session" }, 404);
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.patch("/api/v1/sessions/:id", async (c) => {
	const parsed = renameRequestSchema.safeParse(await c.req.json());
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		await host.rename(c.req.param("id"), parsed.data.name);
		return c.json({ ok: true });
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

app.post("/api/v1/sessions/:id/fork", async (c) => {
	const parsed = forkRequestSchema.safeParse(await c.req.json());
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		const forked = await host.fork(c.req.param("id"), parsed.data.entryId, parsed.data.position ?? "before");
		return c.json(forked.snapshot(), 201);
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.get("/api/v1/sessions/:id/tree", async (c) => {
	try {
		return c.json(await host.tree(c.req.param("id")));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

// Prompting and message operations -------------------------------------------

app.post("/api/v1/sessions/:id/prompt", async (c) => {
	const parsed = promptRequestSchema.safeParse(await c.req.json());
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		const hosted = await host.ensure(c.req.param("id"));
		// Set before the run starts so the first request already carries the tabs.
		// Missing context clears stale metadata from an earlier turn.
		hosted.setBrowserContext(parseBrowserContextPayload(parsed.data.browserContext));
		// Not awaited: the turn can run for minutes, the answer goes over SSE.
		void hosted
			.prompt(parsed.data.text, parsed.data.images ?? [], parsed.data.streamingBehavior)
			.catch((error: unknown) => {
				hosted.broadcast({ kind: "error", message: errorMessage(error) });
			});
		return c.json({ ok: true }, 202);
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

/**
 * One image of the transcript. The snapshot hands the page an entry id and a
 * block index, so the bytes are read back out of the session file the kernel
 * already wrote: no second copy, and a reload never re-uploads anything.
 */
app.get("/api/v1/sessions/:id/attachments/:entryId/:index", async (c) => {
	try {
		const hosted = await host.ensure(c.req.param("id"));
		const image = hosted.attachment(c.req.param("entryId"), Number(c.req.param("index")));
		if (!image) return c.json({ error: "Unknown attachment" }, 404);
		c.header("Content-Type", image.mimeType);
		// Editing a message rewrites its content, so this URL is not immutable; the
		// digest lets the browser revalidate instead of guessing a lifetime.
		const etag = `"${createHash("sha256").update(image.data).digest("base64url").slice(0, 22)}"`;
		c.header("ETag", etag);
		c.header("Cache-Control", "no-cache");
		if (c.req.header("if-none-match") === etag) return c.body(null, 304);
		return c.body(new Uint8Array(Buffer.from(image.data, "base64")));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

/** Larger files are streamed by the browser from disk, not handed to the page. */
const MAX_FILE_BYTES = 32 * 1024 * 1024;

/**
 * One workspace file, for the preview panel. Confined to the session cwd by
 * resolveWorkspaceFile, so a path in a transcript cannot reach outside it.
 */
app.get("/api/v1/sessions/:id/files", async (c) => {
	const requested = c.req.query("path");
	if (!requested) return c.json({ error: "path is required" }, 400);
	try {
		const hosted = await host.ensure(c.req.param("id"));
		const resolved = resolveWorkspaceFile(hosted.cwd, requested);
		if (!resolved.ok) return c.json({ error: resolved.message }, 404);
		if (resolved.size > MAX_FILE_BYTES) return c.json({ error: "文件太大，无法在页面里预览" }, 413);
		const stats = statSync(resolved.absolutePath);
		const etag = `"${stats.size.toString(36)}-${Math.floor(stats.mtimeMs).toString(36)}"`;
		c.header("ETag", etag);
		// The agent may rewrite the file after registering it, so let the browser revalidate.
		c.header("Cache-Control", "no-cache");
		if (c.req.header("if-none-match") === etag) return c.body(null, 304);
		const name = resolved.relativePath.split("/").pop() ?? "file";
		const disposition = c.req.query("download") === "1" ? "attachment" : "inline";
		c.header("Content-Type", mimeOf(resolved.absolutePath));
		c.header("X-Content-Type-Options", "nosniff");
		c.header("Content-Disposition", `${disposition}; filename*=UTF-8''${encodeURIComponent(name)}`);
		return c.body(new Uint8Array(readFileSync(resolved.absolutePath)));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

app.post("/api/v1/sessions/:id/abort", async (c) => {
	try {
		const hosted = await host.ensure(c.req.param("id"));
		// Do not wait for the kernel to settle: a tool that ignores the signal may
		// hold that promise, and the page must get its acknowledgement now. The
		// session stream reports the settled state when the run really stops.
		void hosted.abort().catch(() => undefined);
		return c.json({ ok: true }, 202);
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

app.post("/api/v1/sessions/:id/messages/:entryId/edit", async (c) => {
	const parsed = editMessageRequestSchema.safeParse(await c.req.json());
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		const snapshot = await host.editMessage(
			c.req.param("id"),
			c.req.param("entryId"),
			parsed.data.content,
			parsed.data.resend ?? true,
			parsed.data.images ?? [],
		);
		return c.json(snapshot);
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.post("/api/v1/sessions/:id/messages/:entryId/regenerate", async (c) => {
	try {
		return c.json(await host.regenerate(c.req.param("id"), c.req.param("entryId")));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.post("/api/v1/sessions/:id/messages/:entryId/omit", async (c) => {
	try {
		return c.json(await host.omitMessage(c.req.param("id"), c.req.param("entryId")));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.post("/api/v1/sessions/:id/navigate", async (c) => {
	const parsed = navigateRequestSchema.safeParse(await c.req.json());
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		return c.json(await host.navigate(c.req.param("id"), parsed.data.entryId, parsed.data.summarize ?? false));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.post("/api/v1/sessions/:id/compact", async (c) => {
	const parsed = compactRequestSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		return c.json(await host.compact(c.req.param("id"), parsed.data.instructions));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.post("/api/v1/sessions/:id/queue/clear", async (c) => {
	try {
		return c.json(await host.clearQueue(c.req.param("id")));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

// Models, tools, trust -------------------------------------------------------

app.get("/api/v1/sessions/:id/models", async (c) => {
	try {
		return c.json(await host.listModels(c.req.param("id")));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

app.post("/api/v1/sessions/:id/providers/:providerId/api-key", async (c) => {
	const parsed = providerApiKeyRequestSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		await host.saveProviderApiKey(c.req.param("id"), c.req.param("providerId"), parsed.data.apiKey);
		return c.json(await host.listModels(c.req.param("id")));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.post("/api/v1/sessions/:id/model", async (c) => {
	const parsed = setModelRequestSchema.safeParse(await c.req.json());
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		const model = await host.setModel(
			c.req.param("id"),
			parsed.data.provider,
			parsed.data.id,
			parsed.data.persist ?? true,
		);
		return c.json({ ok: true, model, snapshot: (await host.ensure(c.req.param("id"))).snapshot() });
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.post("/api/v1/sessions/:id/thinking", async (c) => {
	const parsed = setThinkingRequestSchema.safeParse(await c.req.json());
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		const level = await host.setThinking(c.req.param("id"), parsed.data.level, parsed.data.persist ?? true);
		return c.json({ ok: true, level, snapshot: (await host.ensure(c.req.param("id"))).snapshot() });
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

/**
 * What an empty conversation should offer, derived from the session's directory.
 * Nothing is stored: the answer follows the files, so it is right after a clone.
 */
app.get("/api/v1/sessions/:id/suggestions", async (c) => {
	try {
		const hosted = await host.ensure(c.req.param("id"));
		return c.json(suggestFor(hosted.cwd));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

app.get("/api/v1/sessions/:id/tools", async (c) => {
	try {
		return c.json({ tools: await host.tools(c.req.param("id")) });
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

app.post("/api/v1/sessions/:id/full-access", async (c) => {
	const parsed = fullAccessRequestSchema.safeParse(await c.req.json());
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		return c.json(await host.setFullAccess(c.req.param("id"), parsed.data.enabled));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

app.post("/api/v1/sessions/:id/trust", async (c) => {
	const parsed = trustRequestSchema.safeParse(await c.req.json());
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		return c.json(await host.setTrust(c.req.param("id"), parsed.data.trusted));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.get("/api/v1/sessions/:id/export", async (c) => {
	const format = c.req.query("format") === "html" ? "html" : "jsonl";
	try {
		const file = await host.exportSession(c.req.param("id"), format);
		c.header("Content-Type", file.contentType);
		c.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
		return c.body(file.content);
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.post("/api/v1/sessions/:id/approvals/:approvalId", async (c) => {
	const parsed = approvalDecisionSchema.safeParse(await c.req.json());
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		const hosted = await host.ensure(c.req.param("id"));
		const ok = hosted.decideApproval(c.req.param("approvalId"), parsed.data.decision);
		return ok ? c.json({ ok: true }) : c.json({ error: "Approval not found" }, 404);
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

// SSE -----------------------------------------------------------------------

/** One session stream. The snapshot is authoritative; queued events cover the write window. */
function sessionEvents(c: Context, hosted: HostedSession) {
	return streamSSE(c, async (stream) => {
		let stop = (): void => {};
		const done = new Promise<void>((resolve) => {
			stop = resolve;
		});
		let ready = false;
		const queued: Array<{ event: UiEvent; seq: number }> = [];
		const write = (event: UiEvent, seq: number): void => {
			void stream
				.writeSSE({ id: String(seq), event: "ui", data: JSON.stringify({ sessionId: hosted.id, seq, event }) })
				.catch(() => stop());
		};
		const unsubscribe = hosted.subscribe((event, seq) => {
			if (!ready) {
				queued.push({ event, seq });
				return;
			}
			write(event, seq);
		});
		const snapshot = hosted.snapshot();
		await stream
			.writeSSE({ id: String(snapshot.seq), event: "snapshot", data: JSON.stringify(snapshot) })
			.catch(() => stop());
		ready = true;
		for (const item of queued) {
			if (item.seq > snapshot.seq) write(item.event, item.seq);
		}
		const heartbeat = setInterval(() => {
			void stream.writeSSE({ event: "ping", data: "" }).catch(() => stop());
		}, 15000);
		stream.onAbort(() => stop());
		await done;
		clearInterval(heartbeat);
		unsubscribe();
	});
}

app.get("/api/v1/sessions/:id/events", async (c) => {
	try {
		const hosted = await host.ensure(c.req.param("id"));
		return sessionEvents(c, hosted);
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

app.get("/api/v1/events", (c) =>
	streamSSE(c, async (stream) => {
		let stop = (): void => {};
		const done = new Promise<void>((resolve) => {
			stop = resolve;
		});
		const write = (event: unknown): void => {
			void stream
				.writeSSE({ event: "host", data: JSON.stringify(event) })
				.catch(() => stop());
		};
		const unsubscribe = host.subscribe(write);
		// A page that reconnects after sleep is the most likely moment a plan came due.
		scheduler.tick();
		write({ kind: "sessions_changed" });
		const heartbeat = setInterval(() => {
			void stream.writeSSE({ event: "ping", data: "" }).catch(() => stop());
		}, 15000);
		stream.onAbort(() => stop());
		await done;
		clearInterval(heartbeat);
		unsubscribe();
	}),
);

// MCP ------------------------------------------------------------------------

app.get("/api/v1/mcp", async (c) => {
	try {
		return c.json(await mcp.describe());
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 500);
	}
});

app.post("/api/v1/mcp/servers", async (c) => {
	const parsed = mcpServerInputSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		mcp.add(parsed.data);
		return c.json(await mcp.describe(), 201);
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.patch("/api/v1/mcp/servers/:name", async (c) => {
	const parsed = mcpServerPatchSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		await mcp.update(c.req.param("name"), parsed.data);
		return c.json(await mcp.describe());
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.delete("/api/v1/mcp/servers/:name", async (c) => {
	try {
		mcp.remove(c.req.param("name"));
		return c.json(await mcp.describe());
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

// A probe talks to the server itself; a slow or missing one must not hold the page.
app.post("/api/v1/mcp/servers/:name/test", async (c) => {
	try {
		return c.json(await mcp.probe(c.req.param("name")));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.post("/api/v1/mcp/servers/:name/login", (c) => {
	try {
		return c.json(mcp.startLogin(c.req.param("name")), 202);
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.get("/api/v1/mcp/logins/:id", (c) => c.json(mcp.loginResult(c.req.param("id"))));

app.post("/api/v1/mcp/logins/:id/redirect", async (c) => {
	const parsed = redirectUrlRequestSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	return c.json({ accepted: mcp.submitRedirect(c.req.param("id"), parsed.data.url) });
});

app.delete("/api/v1/mcp/logins/:id", (c) => c.json({ cancelled: mcp.cancelLogin(c.req.param("id")) }));

// Skills are read once per session, like `mcp.json`, so both resource pages apply
// their file changes the same way: reload every session that is not mid-run.
app.post("/api/v1/sessions/reload", async (c) => c.json(await host.reloadSessions()));

// Skills ---------------------------------------------------------------------

app.get("/api/v1/skills", async (c) => {
	try {
		return c.json(await skills.describe());
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 500);
	}
});

// Extensions -----------------------------------------------------------------

app.get("/api/v1/extensions", async (c) => {
	try {
		return c.json(await extensions.describe());
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 500);
	}
});

app.post("/api/v1/extensions/toggle", async (c) => {
	const parsed = extensionToggleSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "请求格式不对" }, 400);
	try {
		return c.json(await extensions.setEnabled(parsed.data));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 500);
	}
});

// Automations ----------------------------------------------------------------

app.get("/api/v1/automations", (c) =>
	c.json({ automations: automations.list(), scheduler: scheduler.status() }),
);

app.post("/api/v1/automations", async (c) => {
	const parsed = automationInputSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		const created = automations.create(parsed.data);
		return c.json(created, 201);
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.patch("/api/v1/automations/:id", async (c) => {
	const parsed = automationPatchSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		return c.json(automations.update(c.req.param("id"), parsed.data));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.delete("/api/v1/automations/:id", (c) => {
	try {
		automations.remove(c.req.param("id"));
		return c.json({ ok: true });
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 404);
	}
});

app.get("/api/v1/automations/:id/runs", (c) => {
	const before = Number(c.req.query("before"));
	const limit = Number(c.req.query("limit") ?? 20);
	return c.json({
		runs: automations.runs(
			c.req.param("id"),
			Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 100) : 20,
			Number.isFinite(before) && before > 0 ? before : undefined,
		),
	});
});

// A manual run answers immediately; progress arrives on the global stream.
app.post("/api/v1/automations/:id/run", async (c) => {
	try {
		await automations.runNow(c.req.param("id"));
		return c.json({ ok: true }, 202);
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.post("/api/v1/automations/:id/stop", (c) => {
	automationRunner.stop(c.req.param("id"));
	return c.json({ ok: true }, 202);
});

app.post("/api/v1/automations/preview", async (c) => {
	const parsed = schedulePreviewRequestSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	return c.json(automations.preview(parsed.data.schedule));
});

// Backward-compatible "current session" aliases ------------------------------

app.get("/api/v1/session", async (c) => c.json((await currentSession()).snapshot()));

app.get("/api/v1/session/events", async (c) => sessionEvents(c, await currentSession()));

app.post("/api/v1/session/prompt", async (c) => {
	const parsed = promptRequestSchema.safeParse(await c.req.json());
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	const hosted = await currentSession();
	hosted.setBrowserContext(parseBrowserContextPayload(parsed.data.browserContext));
	void hosted
		.prompt(parsed.data.text, parsed.data.images ?? [], parsed.data.streamingBehavior)
		.catch((error: unknown) => {
			hosted.broadcast({ kind: "error", message: errorMessage(error) });
		});
	return c.json({ ok: true }, 202);
});

app.post("/api/v1/session/abort", async (c) => {
	await (await currentSession()).abort();
	return c.json({ ok: true });
});

app.get("/api/v1/models", async (c) => c.json(await host.listModels((await currentSession()).id)));

app.get("/api/v1/model-settings", async (c) => {
	try {
		return c.json(await host.modelSettings());
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.patch("/api/v1/model-settings/providers/:providerId", async (c) => {
	const parsed = modelProviderPatchSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		return c.json(await host.updateModelProvider(c.req.param("providerId"), parsed.data));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.post("/api/v1/model-settings/providers", async (c) => {
	const parsed = createProviderRequestSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		return c.json(await host.createModelProvider(parsed.data));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.delete("/api/v1/model-settings/providers/:providerId", async (c) => {
	try {
		return c.json(await host.deleteModelProvider(c.req.param("providerId")));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.put("/api/v1/model-settings/providers/:providerId/models/:modelId", async (c) => {
	const parsed = modelEditSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		return c.json(
			await host.editModel(c.req.param("providerId"), c.req.param("modelId"), parsed.data),
		);
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.delete("/api/v1/model-settings/providers/:providerId/models/:modelId", async (c) => {
	try {
		return c.json(await host.deleteModel(c.req.param("providerId"), c.req.param("modelId")));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.post("/api/v1/model-settings/providers/:providerId/fetch-models", async (c) => {
	try {
		return c.json({ models: await host.fetchProviderModels(c.req.param("providerId")) });
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.post("/api/v1/model-settings/providers/:providerId/import-models", async (c) => {
	const parsed = importModelsRequestSchema.safeParse(await c.req.json().catch(() => ({})));
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		return c.json(await host.importModels(c.req.param("providerId"), parsed.data.models));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.post("/api/v1/session/model", async (c) => {
	const parsed = setModelRequestSchema.safeParse(await c.req.json());
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		const hosted = await currentSession();
		const model = await host.setModel(hosted.id, parsed.data.provider, parsed.data.id, parsed.data.persist ?? true);
		return c.json({ ok: true, model, snapshot: hosted.snapshot() });
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

app.post("/api/v1/session/thinking", async (c) => {
	const parsed = setThinkingRequestSchema.safeParse(await c.req.json());
	if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
	try {
		const hosted = await currentSession();
		const level = await host.setThinking(hosted.id, parsed.data.level, parsed.data.persist ?? true);
		return c.json({ ok: true, level, snapshot: hosted.snapshot() });
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

// Connectors -----------------------------------------------------------------

app.get("/api/v1/connectors", (c) => c.json({ connectors: connectors.list() }));

app.get("/api/v1/connectors/:id", (c) => {
	const detail = connectors.driver(c.req.param("id"))?.detail();
	if (!detail) return c.json({ error: "没有这个连接器" }, 404);
	return c.json(detail);
});

app.put("/api/v1/connectors/:id", async (c) => {
	const driver = connectors.driver(c.req.param("id"));
	if (!driver) return c.json({ error: "没有这个连接器" }, 404);
	const body = await c.req.json().catch(() => null);
	try {
		// The driver validates: a patch is connector-specific, so this route is the
		// trust boundary and must not guess the shape.
		return c.json(await driver.patch(body));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, errorMessage(error) === "请求格式不对" ? 400 : 500);
	}
});

app.post("/api/v1/connectors/:id/toggle", async (c) => {
	const driver = connectors.driver(c.req.param("id"));
	if (!driver) return c.json({ error: "没有这个连接器" }, 404);
	const parsed = connectorToggleRequestSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "请求格式不对" }, 400);
	try {
		return c.json(await driver.setEnabled(parsed.data.enabled));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 500);
	}
});

app.post("/api/v1/connectors/:id/oauth/start", (c) => {
	const driver = connectors.driver(c.req.param("id"));
	if (!driver?.authorizationUrl) return c.json({ error: "这个连接器不需要授权" }, 404);
	try {
		return c.json({ url: driver.authorizationUrl() });
	} catch (error) {
		return c.json({ error: errorMessage(error) }, 400);
	}
});

/** The provider redirects the browser here, so this answers with a page, not JSON. */
app.get("/api/v1/connectors/:id/oauth/callback", async (c) => {
	const driver = connectors.driver(c.req.param("id"));
	if (!driver?.completeAuthorization) return c.html(callbackPage(false, "这个连接器不支持授权。"), 404);
	const code = c.req.query("code") ?? "";
	const state = c.req.query("state") ?? "";
	if (code.length === 0 || state.length === 0) return c.html(callbackPage(false, "回调缺少 code 或 state。"), 400);
	const result = await driver.completeAuthorization(code, state);
	return c.html(callbackPage(result.ok, result.message), result.ok ? 200 : 400);
});

app.post("/api/v1/connectors/:id/test", async (c) => {
	const driver = connectors.driver(c.req.param("id"));
	if (!driver) return c.json({ error: "没有这个连接器" }, 404);
	const body = await c.req.json().catch(() => null);
	try {
		return c.json(await driver.test(body));
	} catch (error) {
		return c.json({ error: errorMessage(error) }, errorMessage(error) === "请求格式不对" ? 400 : 500);
	}
});

// Static page ---------------------------------------------------------------

// The desktop build serves the built SPA from the same origin as the API, so the
// page's relative fetches and EventSource work without a Vite proxy. Development
// leaves this unset and Vite serves the page.
if (webRoot) {
	app.use("/*", serveStatic({ root: webRoot }));
	// SPA fallback: unknown API paths must stay 404 instead of returning HTML.
	app.get("*", (c, next) =>
		c.req.path.startsWith("/api/") ? next() : serveStatic({ root: webRoot, path: "index.html" })(c, next),
	);
}

// The desktop shell stops the server through this route, so a running turn is
// disposed (session file flushed) before the process goes away.
app.post("/api/v1/shutdown", (c) => {
	void shutdown();
	return c.json({ ok: true });
});

const httpServer = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, (info) => {
	console.log(`milo-web: http://127.0.0.1:${info.port}  (cwd ${cwd})`);
});

async function shutdown(): Promise<void> {
	scheduler.stop();
	feishu.stop();
	try {
		await host.dispose();
	} catch {
		// Shutdown must not trap the process.
	}
	httpServer.close();
	setTimeout(() => process.exit(0), 200).unref();
}
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
