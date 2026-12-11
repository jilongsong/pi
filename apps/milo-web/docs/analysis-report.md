# milo-web 代码分析报告

- 分析对象：`apps/milo-web`（Milo 的 Web 客户端）
- 分析日期：2026-12-11
- 范围：`src/` 全部 89 个文件、README、构建与脚本配置、对内核 `packages/coding-agent` 的相关调用点
- 方式：逐文件通读 + `tsc --noEmit` + 两个行为探针（投影函数、Zod 契约）

---

## 0. 结论先行

这是一个按产品标准做的实现，不是 demo：每会话独立 runtime、快照 + 序号回放、审批策略、会话树、导出、桌面端复用都做了明确取舍，注释普遍解释"为什么"。

结构与风险集中在两点：

1. **同一套事件投影写了两遍**（服务端 `HostedSession.#apply` 与页面 `store.apply`），连常量都复制。任何一侧漏改都会表现为"刷新对、实时错"。
2. **投影层有一个可复现的缺陷**：`bashExecution` / `branchSummary` / `compactionSummary` 会变成 `role: "system"`、`blocks: []` 的空消息，在会话里留下空白回合并算进消息数。

功能空白与 README「下一步」基本一致：附件、工具开关界面、模型登录、语法高亮、虚拟滚动。

---

## 1. 项目定位与运行形态

Vite 8 + React 19 前端，Hono + `@hono/node-server` 后端，直接嵌入 `@earendil-works/pi-coding-agent` 的 `AgentSessionRuntime`。同一份服务端代码被三个宿主复用：

| 场景 | 进程形态 | 页面来源 |
|---|---|---|
| `npm run dev` | `scripts/dev.mjs` 起两个子进程（`dev:server` + `dev:web`），任一退出就一起停；Windows 用 `taskkill /T /F` 防孤儿 | Vite 5173，`/api` 代理到 8787，`changeOrigin: false` 保留 Host |
| 单独后端 | `node src/server/main.ts`，只绑 `127.0.0.1` | 无（纯 API） |
| 桌面端 | Electron 子进程；`ELECTRON_RUN_AS_NODE` 被主动删除，避免 agent 起的 worker 变成 Node | `MILO_WEB_WEB_ROOT` 指向的 `dist/`，同端口托管，SPA fallback 不吞 `/api/*` |

环境变量：`MILO_WEB_PORT`（8787）、`MILO_WEB_CWD`（agent 工作目录）、`MILO_WEB_WEB_ROOT`（静态产物）。

安全边界只有三道，都在 `main.ts` 全局中间件：

1. `Origin` 存在且不等于 `http://<Host>` → 403（开发期 Vite 保留 Host，所以仍然通得过）。
2. `Sec-Fetch-Site: cross-site` → 403。
3. 设置了 `webRoot` 时，Host 必须是 `127.0.0.1` / `localhost`（防 DNS rebinding）。

明确不做鉴权：注释写明"loopback 不是授权边界，本地浏览器里的任何页面都能访问本端口"，真正的防线是 Origin 与 Host 匹配。

`POST /api/v1/shutdown` 是给 Electron 用的：先 `host.dispose()` 把会话文件刷盘，再关 HTTP，最后 200ms 后 `process.exit(0)`。

---

## 2. 代码规模

| 区域 | 行数 | 说明 |
|---|---:|---|
| `src/contract/` | 422 | 2 文件：`api.ts`（REST 形状）、`events.ts`（UiEvent / SSE） |
| `src/server/` | 2127 | `main.ts` 469、`session-host.ts` 1178、`project.ts` 306、`approvals.ts` 174 |
| `src/web/` 核心 | 1087 | `App.tsx` 152、`store.ts` 315、`api.ts` 168、`styles.css` 454 |
| `src/web/components/` | 2888 | 24 个界面组件（`WorkbenchPanel` 398、`ToolRun` 291、`AssistantTurn` 290 最大） |
| `src/web/lib/` | 143 | `session.ts`、`useSessionActions.ts`、`useSmoothedText.ts` |
| `src/web/ui/` | 1566 | 自建 Kit 19 个组件 + `liquid-glass/`（shader + displacement） |
| `src/web/showcase/` | 1240 | 组件展示页（`showcase.html`） |
| `src/web/mock/` | 324 | 离线 fixture + 布局预览（`mock.html`） |
| `src/web/components/ui/` | 118 | 旧 shadcn kit，**0 引用**（见 7.6） |

`tsc --noEmit` 通过；`strict`、`erasableSyntaxOnly`、`verbatimModuleSyntax`、`allowImportingTsExtensions` 全开。

---

## 3. 数据流

### 3.1 一次 prompt 的完整链路

```
Composer.submit
  → POST /api/v1/sessions/:id/prompt        202，不 await（回合可能几分钟）
  → AgentSession.prompt
  → AgentSessionEvent（订阅）
  → EventProjector.project(event) → UiEvent[]
  → HostedSession.broadcast
        #apply 更新服务端视图态 → #seq += 1 → 推给 subscribers
  → streamSSE "ui" { sessionId, seq, event }
  → store.apply(event, seq)
  → Thread → AssistantTurn → StreamingMarkdown / ToolRun
```

核心约定：**REST 只发命令，内容状态只从 SSE 流入**。凡是"必须同步拿到新视图"的操作例外——model、thinking、edit、regenerate、navigate、compact、trust、fork、queue/clear 直接返回完整快照。

### 3.2 回放的三道闸

1. **服务端先订阅、后取快照**（`main.ts:290-312`）：`ready=false` 期间事件进 `queued`，快照发出后才按 `seq > snapshot.seq` 补写，堵住"快照与事件之间"的写入窗口。
2. **客户端丢旧快照**（`store.ts:137`）：同会话且 `snapshot.seq < current.seq` 时 `load()` 直接返回。
3. **客户端丢旧事件**（`store.ts:202`）：`seq <= current.seq` 返回。

`reset` 是唯一不改状态的 `ui` 事件：它只让 `App.tsx:112-116` 重拉快照并刷新列表，避免"增量替换"和"全量替换"两条路径同时改 `messages`。这个决策让 `reloadFromSession` 可以放心重建投影器。

### 3.3 双 SSE

- 会话流 `/api/v1/sessions/:id/events`：`snapshot` 一次，随后 `ui` 事件，15 秒 `ping`。多标签页各看一个会话，互不切服务端"当前会话"。
- 全局流 `/api/v1/events`：`sessions_changed` / `session_status` / `session_deleted`，连接即先发一次 `sessions_changed`。页面 120ms 去抖后重拉列表。

---

## 4. 服务端实现

### 4.1 会话池（`session-host.ts`）

| 机制 | 参数 | 目的 |
|---|---|---|
| `#sessions` | — | 每会话一个 `HostedSession`（runtime + 视图态 + 订阅者） |
| `#pendingHosts` | — | 并发 `open` 同一会话时不建两个 runtime |
| `#currentId` | — | 只服务旧别名 `/api/v1/session/*` |
| 上限 | `MAX_ACTIVE_SESSIONS = 12` | 每个 runtime 带 extension runner 与可能的 MCP 连接 |
| 淘汰 | LRU（`lastActiveAt`） | 跳过 current / 运行中 / 有订阅者 |
| 空闲回收 | 有消息 30 分钟，空会话 5 分钟 | 60 秒扫一次，`unref` 不阻塞退出 |
| 空会话 | 切走即弃（`#dropEmpty`） | 对齐内核"空会话不落盘"，防侧栏被连点"新建"堆满 |

被回收的会话再次访问时，`ensure()` 通过 `SessionManager.findById` 重新开、重建视图态，所以淘汰是安全的。

### 4.2 三处投影，一个状态

| 来源 | 位置 | 行为 |
|---|---|---|
| 磁盘 | `projectHistory`（:82） | 只取 `getBranch()`（活动分支）；`context_edit` 生效；`replacement === null` 跳过；compaction 不隐藏历史 |
| 实时 | `EventProjector.project`（`project.ts`） | 内核事件 → 12 种 `UiEvent` |
| 快照 | `snapshot()` | 现算 `getSessionStats()`、`contextUsage`、`trust`、`persisted`、`approvals` |

`projectHistory` 的取舍有注释说明：**界面显示 transcript，不是模型上下文**——压缩后旧回合不消失，但 context edit（改写/排除）仍然生效。这是正确的产品语义。

### 4.3 投影规则（`project.ts`）

- 消息 id 由投影器分配（`m<n>`），一个运行中的回合只拥有一个流式消息，因此单个 `#current` 足够归属 delta；`message_end` 到达时补上 `entryId`（`sessionManager` 的条目 id），后续编辑/分叉都依赖它。
- **系统消息不过线**：它们携带完整 prompt，进快照会让每次请求都背上整份系统提示。
- `toolResult` 的 diff 从 `details.patch` 取，限 20k 字符；历史路径与实时路径都覆盖。
- `partialText` 先取 content block，再回退到 `details.output`（bash 的 partial 是完整快照，所以 `mode: "replace"`；`bash_execution_update` 才是 `append`）。
- `formatError` 把 `401: {"message":"…"}` 压成 `401 message`，并去掉只对 provider 支持工单有用的 `request_id`。
- `thinking_level_changed` 不带模型能力列表，`broadcast` 里用 session 现算补上（`session-host.ts:396`），避免页面把思考选择器清空。

### 4.4 裁剪上限

| 常量 | 值 | 位置 |
|---|---|---|
| `MAX_TOOL_OUTPUT` | 12 000 字符（保留尾部） | `session-host.ts:61` |
| `MAX_TOOL_ROWS` | 500 行 | `session-host.ts:63` |
| `MAX_PATCH_CHARS` | 20 000 | `project.ts` |
| `MAX_TREE_TEXT` | 140 | `session-host.ts` |

### 4.5 审批（`approvals.ts`）

- 只读白名单 9 个：`read / ls / grep / find / glob / web_search / web_fetch / fetch / tool_search`；其余全部走内核 `tool_call` 钩子。
- 四档决策：`once` / `session`（进程内 Set）/ `always`（原子写 `~/.milo/agent/milo-approvals.json`，tmp + rename）/ `deny`。
- 三条中止路径都归到 deny：5 分钟超时、`ctx.signal` abort、`dispose()` 时的 `close()`。
- 写盘失败不改变本次决策（"只读 agent 目录不该让工具调用失败"）。

### 4.6 会话操作

- 所有重写类操作统一 `#requireIdle`：`isStreaming` 或 `isCompacting` 直接拒绝，错误信息为中文并原样回给页面。
- `editMessage(resend)` / `regenerate` **只回退、不发 prompt**。原因写在代码里："在这里发会与 HTTP 响应赛跑，事件可能灌进页面马上要被替换的消息列表"。已对照内核 `resolveTreeNavigationTarget`：对 user 条目返回 parent + `editorText`，所以"回退后由页面再发"与 TUI 编辑流程一致。
- `regenerate` 取 `buildSessionProjection()` 的文本而非原始 entry，保证"改写过的消息重新生成时看到改写版"。
- `omitMessage` 用 `appendContextEdit(entryId, null)`，不删分支。
- `delete` 三级回退：`trash` CLI → 同目录 `.trash/`（被 `SessionManager.list` 忽略）→ `rm`。
- 导出走 `mkdtemp` + `finally rm`，不污染工作区；文件名做 `[\\/:*?"<>|]` 过滤。
- `#modelRuntimeFor()` 单例共享 `ModelRuntime`（`auth.json` / `models.json` 是 agent 级的），创建失败清空以便重试。

---

## 5. 前端实现

### 5.1 store 是投影的第二份实现

`store.apply` 与服务端 `HostedSession.#apply` 是同一套状态机：消息追加/替换、delta 拼接、tool 行状态、`seq` 判定，连 `MAX_TOOL_OUTPUT` / `MAX_TOOL_ROWS` 都各有一份。消息放在 zustand 里而不是组件 state，是为了让一次 delta 只替换一条消息。

### 5.2 渲染分组

内核每个模型回合发一条 assistant 消息，一次用户请求会跑好几条。`groupTurns` 按 user 边界折叠成"一个回合"，`AssistantTurn` 再把回合内所有 block 拍平重组为：

```
thinking（全部收集成一个折叠条目，放回合顶部）
prose（Markdown，多段用空行拼接）
tools（连续 toolCall 合并成一个"执行记录"组）
```

thinking 从行内抽到顶部是刻意的：否则每一步都重复一次"思考 / 执行记录"表头。

### 5.3 流式渲染

两层配合：

- `useSmoothedText`：rAF 排空，32ms（短文本）/ 56ms（>3200 字符）两档帧率，速率 95–280 字/秒，用 `backlog * 3.2` 自适应；目标缩短视为重置立刻对齐。
- `StreamingMarkdown`：按 `UNIT` 正则切成 Latin 词 / CJK 字符 / 空白，只给"刚到的"单元包 `<span class="bloom-unit">`；`BLOOM_WINDOW = 80` 让 key 稳定，动画能播完不被下一帧打断。空白不动画。
- 超过 `MAX_MARKDOWN_LENGTH = 30 000` 字符退化为纯文本，避免流式重排卡顿。
- `Markdown.tsx` 用 `react-markdown` + `remark-gfm`，不启用 raw HTML；`safeUrl` 只放行 `http(s)` / `mailto` / `#` / `/` 与 `data:image/`；外链 `target="_blank" rel="noreferrer noopener"`。

### 5.4 布局与交互面

- 左：`Sidebar`（244 → 68px，品牌、新建任务、能力库、自动化任务、当前目录）。
- 中：白色内容岛 + `SessionBar`（标题、消息数、会话菜单、新建、分支树、压缩、上下文用量、目录、面板开关）。
- 右：`WorkbenchPanel`（320 .. `viewport - 244 - 380`；指针拖拽、键盘 ±24px、双击复位；`role="separator"` 带 aria-valuenow）；会话历史 / 产物 / 任务三个 tab，后两个为空状态占位。
- 输入条：`Composer`，1–6 行自适应（最大 156px），IME 期间 Enter 不发送，运行时切"插话/排队"与停止；`ApprovalBar`、`QueueBar` 在同一列上方。
- 已实现的操作：编辑重发 / 仅改写上下文、重新生成、分叉（before/at）、从上下文排除、压缩、会话树导航（可选摘要）、信任、导 HTML/JSONL、模型与思考等级、上下文用量、队列清空、三档审批。

### 5.5 其他前端细节

- `main.tsx` 跟随系统深色（`prefers-color-scheme` + `.dark` class）。
- `Thread` 的"贴底跟随"用 `ResizeObserver` 监听内容高度（因为平滑文本会在两次 store 更新之间继续长高），滚动时以 48px 阈值判断是否取消跟随。
- `mock.html` 用固定 fixture 渲染**真实** `Workspace`，`#dark` / `#empty` / `#stream` 三个开关，`#stream` 以 170ms 间隔灌字符回放一段流式回答。

---

## 6. 契约层

- 25+ 个 Zod schema，`discriminatedUnion` 全部带 `kind`。设计意图：**内核的 `AgentSessionEvent` 不过线**——其 `details` 是 `unknown`，不一定能结构化克隆。`UiEvent` 是纯可序列化的 UI 投影。
- 校验只发生在入站：路由用 `safeParse` 校验请求体。**出站 payload 与前端 `JSON.parse` 都靠 `as`**，所以 contract 目前是"有类型保证的文档"，不是运行时契约。要真正防腐化，至少前端应 `parse`，失败即触发 `reset` 重拉。

---

## 7. 问题清单

### P1（功能缺陷，建议先修）

**7.1 `bashExecution` / `branchSummary` / `compactionSummary` 变成空消息**

`toUiMessage`（`project.ts:93`）只丢弃字面 `"system"`，其余角色在 `:133` 统一落到 `role: "system"`，而 `toBlocks(record.content)` 对这些角色返回 `[]`。实测：

```
bashExecution     => {"role":"system","blocks":[]}
branchSummary     => {"role":"system","blocks":[]}
compactionSummary => {"role":"system","blocks":[]}
system            => null
```

后果：

- 用户敲 `!ls`、或发生过分支摘要/压缩的会话，thread 里多出空白回合（`AssistantTurn` 无 block，只剩 32px 间距）。
- `messageCount`、会话栏"N 条消息"被算大。

修法：按 role 显式分支——`bashExecution` 用 `command` + `output` 渲染，`*Summary` 渲染 `summary` 或按 `display` 语义丢弃。一个投影单测即可覆盖。

**7.2 prompt 的 202 早于 preflight 失败**

`POST .../prompt` 校验完请求体立即返回 202，内核侧"没有模型 / 凭证无效"这类错误以 SSE `error` 事件到达（`main.ts:133`）。而 `Composer` 只在 HTTP 失败时恢复草稿（`Composer.tsx:62-74`），所以这段文字会丢。建议：路由里先 `await` 一次 preflight，或页面把 `error` 与最近一次发送关联并回填草稿。

**7.3 消息 id 跨重载不稳定**

实时消息 id 是 `m<n>`（投影器分配），重载后 `projectHistory` 用 `entryId`。功能上由 `reset` → 全量快照兜住，但整条 thread 会因 key 变化全部重挂载，展开的工具/diff、折叠状态全丢。

### P2（维护性）

**7.4 投影双份实现**

`HostedSession.#apply` 与 `store.apply` 各约 100 行同构 switch + 重复常量。可行收敛：把"事件 + 状态 → 状态"写成 `contract/` 里的纯函数，服务端与页面共用（两侧字段已高度接近）。

**7.5 前后端重复的小工具**

`firstUserText`（`project.ts:80` / `lib/session.ts:8`）、`textOf` / `textFromContent` 各有一份。

**7.6 死代码与错位配置**

| 路径 | 状态 |
|---|---|
| `src/web/components/ui/{button,card,separator,textarea}.tsx` | 旧 shadcn kit，0 引用 |
| `src/web/components/Rail.tsx` | 0 引用，已被 `Sidebar` 取代 |
| `design/*.html` | 静态设计稿，未进构建 |
| `components.json` 的 `ui` 别名 | 仍指向 `@/web/components/ui`（旧的），实际在用的是 `src/web/ui/components` |

最后一条有实际影响：按 shadcn CLI 继续加组件会加到错目录。

**7.7 没有测试**

无 `test` 脚本、无测试文件。最该测的正好是已经纯函数化的两块：`seq` / 快照不变量、`projectHistory` 与 `projector` 的投影（7.1 一个单测就能挡住）。

**7.8 React 双份**

仓库根 19.3.0、本 app 19.3.1，靠 `vite.config.ts` 的 `dedupe: ["react", "react-dom"]` 兜住。建议统一版本，否则后续接入 vitest / 其他工具链容易再踩一次 null dispatcher。

**7.9 README 与代码偏差**

- 模型下拉实际是"隐藏未配置 provider 的全部模型 + 只标注当前 provider 未配置 + 显示被隐藏的数量"（`ModelPicker.tsx:57-63`），README 写的是"带未配置标记"。
- 结构图漏了 `ui/`、`showcase/`、`api.ts`、`styles.css`、`components/ui/`（若保留）。
- 未记录：12 会话上限与淘汰规则、空会话 5 分钟回收、`/api/v1/shutdown`、导出临时目录、审批写入路径。

### P3（细节）

| # | 项 | 说明 |
|---|---|---|
| 7.10 | `thinking` 事件的 `level` 是 `z.string()` | snapshot 里是 enum；`uiApproval.args` 为 `z.unknown()`，等于没校验（可接受，但要知道） |
| 7.11 | `summary()` 用 header 时间戳当 `createdAt` | 语义是"创建"，实现是"修改"；真实 cread 只在 `list()` 里从 `SessionInfo` 覆盖回来 |
| 7.12 | 全局隐藏滚动条 | `scrollbar-width: none` + `::-webkit-scrollbar` 高度 0；可发现性靠滚轮/键盘 |
| 7.13 | 硬编码阈值 | 贴底判定 48px、列表刷新去抖 120ms、面板最小宽度常量 |
| 7.14 | 消息计数语义不一致 | `SessionBar` 用 `messages.length`（含 toolResult），侧栏用 `messageCount`（投影长度） |

---

## 8. 建议的后续动作

按投入产出排序：

1. **修 7.1**（空 system 消息），并补一个投影单测；顺手把 `toUiMessage` 的角色分派写成显式 `switch`。
2. **收敛投影**（7.4）：把事件状态机提到 `contract/`，服务端与页面共用，删掉重复常量。这一项同时让 7.7 的测试变得低成本。
3. **清理**（7.6）：删旧 kit 与 `Rail.tsx`，修正 `components.json` 别名，统一 React 版本（7.8），同步 README（7.9）。
4. **契约硬化**（第 6 节）：前端对快照与事件做 `parse`，失败走 `reset`。
5. 功能面继续按 README「下一步」推进：附件、工具开关与斜杠命令、模型登录、语法高亮与虚拟滚动。

---

## 附录：关键文件索引

| 关注点 | 文件 |
|---|---|
| 进程启动、路由、双 SSE、安全中间件 | `src/server/main.ts` |
| 会话池、投影状态、审批接线、模型/信任/导出 | `src/server/session-host.ts` |
| 内核事件 → UiEvent | `src/server/project.ts` |
| 工具审批 broker | `src/server/approvals.ts` |
| REST 与事件契约 | `src/contract/api.ts`、`src/contract/events.ts` |
| 页面数据接线（列表、会话流、全局流） | `src/web/App.tsx` |
| 页面状态与事件应用 | `src/web/store.ts` |
| 回合分组与渲染 | `src/web/components/Thread.tsx`、`AssistantTurn.tsx`、`ToolRun.tsx` |
| 流式渲染 | `src/web/lib/useSmoothedText.ts`、`components/StreamingMarkdown.tsx`、`Markdown.tsx` |
| 布局骨架与右侧面板 | `components/Workspace.tsx`、`Sidebar.tsx`、`SessionBar.tsx`、`WorkbenchPanel.tsx` |
| 设计 token 与工具类 | `src/web/styles.css` |
| 桌面端约定 | `apps/milo-desktop/src/main.mjs`、`server-process.mjs` |
