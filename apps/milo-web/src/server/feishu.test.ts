// The Feishu connector's rules, without a network.
//
// Everything the connector decides on its own lives here: what a message means,
// which messages are repeats, when a streamed card gets patched, and what the
// cards look like. The SDK and the long connection are the only parts that need
// a real app.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { FeishuSender } from "./feishu/api.ts";
import { ApprovalCards, DECISION_LABELS, describeCall } from "./feishu/approval-cards.ts";
import { approvalCard, approvalResolvedCard, clipText, streamingCard } from "./feishu/card.ts";
import {
	bindingKey,
	Dedupe,
	decideInbound,
	parseCommand,
	readCardAction,
	readMessageEvent,
	stripMentions,
} from "./feishu/inbound.ts";
import { collectAttachments, promptMime, promptText, safeFileName } from "./feishu/attachments.ts";
import { FeishuStore } from "./feishu/config.ts";
import { LarkUserStore, needsRefresh, usable } from "./feishu/lark-user.ts";
import { authorizeUrl, callbackPage, OauthStates } from "./feishu/oauth.ts";
import { type Clock, StreamCard, textContent } from "./feishu/outbound.ts";

/** Records what the connector would have sent. */
class FakeSender implements FeishuSender {
	created: { chatId: string; msgType: string; content: string }[] = [];
	replied: { messageId: string; msgType: string; content: string }[] = [];
	patched: { messageId: string; content: string }[] = [];
	failCreate = false;
	failPatch = false;

	async create(chatId: string, msgType: string, content: string): Promise<{ messageId?: string }> {
		if (this.failCreate) throw new Error("create failed");
		this.created.push({ chatId, msgType, content });
		return { messageId: "om_card" };
	}

	async reply(messageId: string, msgType: string, content: string): Promise<{ messageId?: string }> {
		this.replied.push({ messageId, msgType, content });
		return { messageId: "om_reply" };
	}

	async patch(messageId: string, content: string): Promise<void> {
		if (this.failPatch) throw new Error("patch failed");
		this.patched.push({ messageId, content });
	}
}

/** Time the test controls, so throttling is asserted instead of waited out. */
class FakeClock implements Clock {
	time = 0;
	#timers: { at: number; handler: () => void }[] = [];

	now(): number {
		return this.time;
	}

	setTimeout(handler: () => void, ms: number): unknown {
		const timer = { at: this.time + ms, handler };
		this.#timers.push(timer);
		return timer;
	}

	clearTimeout(handle: unknown): void {
		this.#timers = this.#timers.filter((timer) => timer !== handle);
	}

	/** Advance the clock, running whatever became due, then let the patches settle. */
	async tick(ms: number): Promise<void> {
		this.time += ms;
		for (const timer of [...this.#timers]) {
			if (timer.at > this.time) continue;
			this.#timers = this.#timers.filter((entry) => entry !== timer);
			timer.handler();
		}
		await new Promise((resolve) => setImmediate(resolve));
		await new Promise((resolve) => setImmediate(resolve));
	}
}

const textMessage = {
	event_id: "evt_1",
	message: {
		message_id: "om_1",
		chat_id: "oc_1",
		chat_type: "group",
		create_time: "1700000000000",
		body: { content: JSON.stringify({ text: "@_user_1 帮我看看这个 bug" }) },
		mentions: [{ key: "@_user_1", name: "milo", id: { open_id: "ou_bot" } }],
	},
	sender: { sender_id: { open_id: "ou_human" }, sender_type: "user" },
};

describe("inbound", () => {
	it("reads the message body, mentions and thread of a wire event", () => {
		const message = readMessageEvent({ header: { event_id: "evt_1" }, event: textMessage });
		assert.ok(message);
		assert.equal(message.chatId, "oc_1");
		assert.equal(message.chatType, "group");
		assert.equal(message.senderOpenId, "ou_human");
		assert.equal(message.mentions[0]?.openId, "ou_bot");
		assert.equal(message.threadId, undefined);
	});

	it("ignores the bot's own echo, app senders and groups without a mention", () => {
		const base = readMessageEvent(textMessage);
		assert.ok(base);
		assert.equal(decideInbound(base, { groupPolicy: "mention" }).kind, "prompt");
		const noMention = { ...base, mentions: [] };
		assert.deepEqual(decideInbound(noMention, { groupPolicy: "mention", botOpenId: "ou_bot" }), {
			kind: "ignore",
			reason: "群里没有 @ 机器人",
		});
		assert.equal(decideInbound(noMention, { groupPolicy: "all", botOpenId: "ou_bot" }).kind, "prompt");
		assert.equal(decideInbound({ ...base, senderType: "app" }, { groupPolicy: "all" }).kind, "ignore");
		assert.equal(
			decideInbound({ ...base, senderOpenId: "ou_bot" }, { groupPolicy: "all", botOpenId: "ou_bot" }).kind,
			"ignore",
		);
	});

	it("strips the mention placeholder from the prompt and parses commands", () => {
		const message = readMessageEvent(textMessage);
		assert.ok(message);
		const decision = decideInbound(message, { groupPolicy: "mention" });
		assert.deepEqual(decision, { kind: "prompt", text: "帮我看看这个 bug" });
		assert.equal(stripMentions("@_user_1 /new", message.mentions), "/new");
		assert.deepEqual(parseCommand("/NEW"), { name: "new" });
		assert.deepEqual(parseCommand("/stop 现在"), { name: "stop" });
		assert.deepEqual(parseCommand("/whatever"), { name: "unknown", token: "/whatever" });
		assert.equal(parseCommand("这是 /new 的说明"), null);
	});

	it("drops repeated deliveries of one event inside the window", () => {
		const dedupe = new Dedupe(1_000, 3);
		assert.equal(dedupe.first("evt_1", 0), true);
		assert.equal(dedupe.first("evt_1", 900), false);
		assert.equal(dedupe.first("evt_1", 1_100), true);
		for (const id of ["a", "b", "c", "d"]) dedupe.first(id, 2_000);
		assert.ok(dedupe.size <= 3);
	});

	it("keys a session per chat and per reply thread", () => {
		assert.equal(bindingKey("oc_1"), "chat:oc_1");
		assert.equal(bindingKey("oc_1", "om_root"), "chat:oc_1:thread:om_root");
	});

	it("reads only its own approval buttons back", () => {
		const action = readCardAction({
			event: {
				event_id: "evt_2",
				operator: { open_id: "ou_human" },
				context: { open_chat_id: "oc_1", open_message_id: "om_card" },
				action: { tag: "button", value: { kind: "milo_approval", approvalId: "ap_1", sessionId: "s_1", decision: "always" } },
			},
		});
		assert.deepEqual(action, {
			approvalId: "ap_1",
			sessionId: "s_1",
			decision: "always",
			chatId: "oc_1",
			messageId: "om_card",
			operatorOpenId: "ou_human",
			eventId: "evt_2",
		});
		assert.equal(readCardAction({ event: { action: { value: { kind: "other" } } } }), null);
		assert.equal(
			readCardAction({ event: { action: { value: { kind: "milo_approval", approvalId: "ap", sessionId: "s", decision: "maybe" } } } }),
			null,
		);
	});
});

describe("cards", () => {
	it("keeps a card editable and shows both ends of a long answer", () => {
		const card = streamingCard({ phase: "answering", text: "短回答" });
		assert.equal((card.config as { update_multi: boolean }).update_multi, true);
		assert.match(JSON.stringify(card), /短回答/);
		const long = `${"前".repeat(5_000)}${"后".repeat(5_000)}`;
		const clipped = clipText(long, 1_000);
		assert.ok(clipped.length < long.length);
		assert.match(clipped, /已省略/);
		assert.match(clipped, /后后后/);
	});

	it("offers the four decisions on an approval card and a terminal one after", () => {
		const card = JSON.stringify(approvalCard({ approvalId: "ap_1", sessionId: "s_1", toolName: "bash", args: { command: "ls" } }));
		for (const label of ["允许一次", "本会话允许", "总是允许", "拒绝"]) assert.match(card, new RegExp(label));
		assert.match(card, /milo_approval/);
		const done = JSON.stringify(approvalResolvedCard("bash", "拒绝", "飞书"));
		assert.match(done, /审批：拒绝/);
	});
});

describe("streaming card", () => {
	it("patches once per interval with the newest text", async () => {
		const sender = new FakeSender();
		const clock = new FakeClock();
		const card = new StreamCard(sender, { chatId: "oc_1", replyTo: "om_1" }, clock, 700);
		await card.start();
		assert.equal(sender.replied.length, 1);
		assert.equal(sender.replied[0]?.msgType, "interactive");
		card.append("一");
		card.append("二");
		card.append("三");
		assert.equal(sender.patched.length, 0, "第一次补丁要等到节流窗口");
		await clock.tick(700);
		assert.equal(sender.patched.length, 1);
		assert.match(sender.patched[0]?.content ?? "", /一二三/);
		await card.finish("done", "耗时 3 秒");
		assert.match(sender.patched.at(-1)?.content ?? "", /耗时 3 秒/);
	});

	it("reports itself broken when the card cannot be created, so text is used", async () => {
		const sender = new FakeSender();
		sender.failCreate = true;
		const card = new StreamCard(sender, { chatId: "oc_1" }, new FakeClock());
		await card.start();
		assert.equal(card.broken, true);
		card.append("文字");
		await card.finish("error", "失败");
		assert.equal(sender.patched.length, 0);
	});

	it("serializes the fallback text content", () => {
		assert.equal(textContent("你好"), JSON.stringify({ text: "你好" }));
	});
});

describe("approval cards", () => {
	it("labels every decision the same way the page does", () => {
		assert.equal(DECISION_LABELS.once, "允许一次");
		assert.equal(DECISION_LABELS.session, "本会话允许");
		assert.equal(DECISION_LABELS.always, "总是允许");
		assert.equal(DECISION_LABELS.deny, "拒绝");
	});

	it("summarizes the argument that tells a person what will happen", () => {
		assert.equal(describeCall("bash", { command: "  ls -la   src " }), "ls -la src");
		assert.equal(describeCall("write", { path: "src/a.ts", content: "x" }), "src/a.ts");
		assert.equal(describeCall("bash", {}), undefined);
		const long = describeCall("bash", { command: "x".repeat(200) });
		assert.ok(long?.endsWith("…"));
	});

	it("posts a card and rewrites it once the decision is in", async () => {
		const sender = new FakeSender();
		const cards = new ApprovalCards(sender);
		const approval = { id: "ap_1", toolCallId: "tc_1", toolName: "bash", args: { command: "rm -rf build" }, createdAt: 1 };
		await cards.ask(approval, "oc_1", "s_1");
		assert.equal(sender.created.length, 1);
		assert.match(sender.created[0]?.content ?? "", /rm -rf build/);
		assert.equal(cards.has("ap_1"), true);
		await cards.resolve("ap_1", "bash", DECISION_LABELS.deny, "飞书");
		assert.equal(cards.has("ap_1"), false);
		assert.match(sender.patched.at(-1)?.content ?? "", /审批：拒绝/);
	});
});

describe("config store", () => {
	it("starts switched off and keeps the stored secret when a save leaves it empty", () => {
		const dir = mkdtempSync(join(tmpdir(), "milo-feishu-"));
		try {
			const store = new FeishuStore(dir);
			const initial = store.config();
			assert.equal(initial.enabled, false);
			assert.equal(initial.groupPolicy, "mention");

			store.save({ appId: "cli_1", appSecret: "secret-1", enabled: true });
			// The page never receives the secret, so it saves the other fields with an empty one.
			store.save({ appId: "cli_2", appSecret: "", groupPolicy: "all" });
			const saved = new FeishuStore(dir).config();
			assert.equal(saved.appId, "cli_2");
			assert.equal(saved.appSecret, "secret-1");
			assert.equal(saved.groupPolicy, "all");
			assert.equal(saved.enabled, true);

			store.saveBindings([
				{
					bindingKey: "chat:oc_1",
					chatId: "oc_1",
					sessionId: "s_1",
					running: false,
					messages: 3,
					updatedAt: 1,
				},
			]);
			assert.equal(new FeishuStore(dir).bindings().length, 1);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("attachments", () => {
	const imageEvent = {
		event_id: "evt_img",
		message: {
			message_id: "om_img",
			chat_id: "oc_1",
			chat_type: "p2p",
			message_type: "image",
			body: { content: JSON.stringify({ image_key: "img_v2_1" }) },
			mentions: [],
		},
		sender: { sender_id: { open_id: "ou_human" }, sender_type: "user" },
	};

	it("reads image keys and keeps an image-only message as a prompt", () => {
		const message = readMessageEvent(imageEvent);
		assert.ok(message);
		assert.deepEqual(message.imageKeys, ["img_v2_1"]);
		assert.equal(message.text, "");
		assert.deepEqual(decideInbound(message, { groupPolicy: "all" }), { kind: "prompt", text: "" });
	});

	it("flattens rich text posts into the prompt", () => {
		const post = readMessageEvent({
			event_id: "evt_post",
			message: {
				message_id: "om_post",
				chat_id: "oc_1",
				chat_type: "p2p",
				message_type: "post",
				body: {
					content: JSON.stringify({
						zh_cn: {
							content: [
								[{ tag: "text", text: "看一下这个 " }, { tag: "a", text: "链接" }],
								[{ tag: "img", image_key: "img_v2_2" }],
							],
						},
					}),
				},
				mentions: [],
			},
			sender: { sender_id: { open_id: "ou_human" }, sender_type: "user" },
		});
		assert.ok(post);
		assert.equal(post.text, "看一下这个 链接");
		assert.deepEqual(post.imageKeys, ["img_v2_2"]);
	});

	it("keeps only the prompt's four image types and names files safely", () => {
		assert.equal(promptMime("image/png"), "image/png");
		assert.equal(promptMime("image/png; charset=binary"), "image/png");
		assert.equal(promptMime(undefined, "a.JPG"), "image/jpeg");
		assert.equal(promptMime("application/pdf", "a.pdf"), undefined);
		assert.equal(safeFileName("../../报告 v1.pdf"), "报告 v1.pdf");
		assert.equal(safeFileName(""), "attachment");
	});

	it("tells the model where the files landed", () => {
		assert.equal(promptText("跑一下", []), "跑一下");
		const withFiles = promptText("跑一下", ["/tmp/a.pdf"]);
		assert.match(withFiles, /飞书附件已保存在本机/);
		assert.match(withFiles, /\/tmp\/a\.pdf/);
		assert.match(promptText("", ["/tmp/a.pdf"]), /^- \/tmp\/a\.pdf$/m);
	});

	it("collects images as base64 and files to disk, skipping what it cannot use", async () => {
		const dir = mkdtempSync(join(tmpdir(), "milo-inbox-"));
		try {
			const message = readMessageEvent({
				event_id: "evt_mix",
				message: {
					message_id: "om_mix_1",
					chat_id: "oc_1",
					chat_type: "p2p",
					message_type: "file",
					body: { content: JSON.stringify({}) },
					mentions: [],
				},
				sender: { sender_id: { open_id: "ou_human" }, sender_type: "user" },
			});
			assert.ok(message);
			const collected = await collectAttachments(
				{ ...message, imageKeys: ["img_ok", "img_bad"], files: [{ key: "file_ok", name: "报表.xlsx" }] },
				{
					image: async (_id, key) => {
						if (key === "img_bad") throw new Error("gone");
						return { bytes: Buffer.from("png"), mimeType: "image/png" };
					},
					file: async () => Buffer.from("xlsx"),
				},
				{ sessionId: "s_1", agentDir: dir },
			);
			assert.equal(collected.images.length, 1);
			assert.equal(collected.savedPaths.length, 1);
			assert.match(collected.savedPaths[0] ?? "", /报表\.xlsx$/);
			assert.deepEqual(collected.skipped, ["图片 img_bad"]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("lark user token", () => {
	it("renews a token near expiry and keeps a fresh one", () => {
		const now = 1_000_000;
		assert.equal(needsRefresh(null, now), true);
		assert.equal(needsRefresh({ accessToken: "t" }, now), false);
		assert.equal(needsRefresh({ accessToken: "t", expiresAt: now + 10 * 60_000 }, now), false);
		assert.equal(needsRefresh({ accessToken: "t", expiresAt: now + 60_000 }, now), true);
		assert.equal(usable({ accessToken: "t", expiresAt: now + 60_000 }, now), false);
		assert.equal(usable({ accessToken: "t", expiresAt: now + 10 * 60_000 }, now), true);
	});

	it("round-trips the token file and reports its state without the token", () => {
		const dir = mkdtempSync(join(tmpdir(), "milo-lark-user-"));
		try {
			const store = new LarkUserStore(dir);
			assert.deepEqual(store.describe(), { present: false, expired: false });
			store.write({ accessToken: "u-1", refreshToken: "r-1", expiresAt: 5_000, scope: "docx:document" });
			const read = new LarkUserStore(dir).read();
			assert.deepEqual(read, { accessToken: "u-1", refreshToken: "r-1", expiresAt: 5_000, scope: "docx:document" });
			const described = new LarkUserStore(dir).describe();
			assert.equal(described.present, true);
			assert.equal("accessToken" in described, false);
			store.clear();
			assert.equal(store.read(), null);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("oauth", () => {
	it("builds Feishu's authorize URL with the registered redirect and a state", () => {
		const url = new URL(
			authorizeUrl({
				appId: "cli_1",
				redirectUri: "http://127.0.0.1:8787/api/v1/connectors/feishu/oauth/callback",
				state: "abc",
			}),
		);
		assert.equal(url.origin, "https://open.feishu.cn");
		assert.equal(url.pathname, "/open-apis/authen/v1/index");
		assert.equal(url.searchParams.get("app_id"), "cli_1");
		assert.equal(url.searchParams.get("state"), "abc");
		assert.equal(url.searchParams.get("redirect_uri"), "http://127.0.0.1:8787/api/v1/connectors/feishu/oauth/callback");
	});

	it("redeems a state once and forgets it after the window", () => {
		const states = new OauthStates(60_000);
		const state = states.start(0);
		assert.equal(states.consume(state, 1_000), true);
		assert.equal(states.consume(state, 1_001), false, "第二次必须失败");
		const stale = states.start(0);
		assert.equal(states.consume(stale, 61_000), false);
		assert.equal(states.consume("never-issued", 0), false);
	});

	it("renders a page for both outcomes", () => {
		assert.match(callbackPage(true, "已保存"), /授权完成/);
		assert.match(callbackPage(false, "过期"), /授权失败/);
		assert.match(callbackPage(false, "过期"), /过期/);
	});
});
