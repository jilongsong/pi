# 智能工作台（workbench）设计

> 当前进度：**S1 与 S3 已落地**——页面读真实数据（`GET /api/v1/workbench/board`），
> 审批可以在页面的信封里直接答（`POST /api/v1/inputs/:id/decide`），答完原会话继续跑。
> S2（工作台自己的会话与工具）、S4（提问）、S5（digest 与推送）、S6（派活）仍按本文实施。

目标：在「项目 = 目录 = 会话」之上加一层**工作台**：它知道每个项目现在到哪一步、下一步做什么、
有什么卡住；它把散在各个会话里的**待你答复的请求**（工具审批、以及后面的 `ask_user_question`）
收成一个队列；它在需要的时候通过飞书提醒你，但从不替你答复。

借鉴：Linear 的 Inbox（请求有归属、有已读/已处理、先到先答）、GitHub 的 review request
（请求属于某个 PR，不是某个聊天窗口）、Kubernetes 的 controller 收敛循环
（把「实际状态」和「声明的目标」对比，只做差异，不做叙事）、Zapier 的失败可见性。

---

## 0. 三条边界

1. **磁盘是记忆，会话可丢。** 工作台的判断依据是 `board.json`，不是它的对话历史。会话可以压缩、
   可以换、可以在重启后新建，板子不动。
2. **拉取，不爬取。** 它不读别人的 transcript 去猜进度。进度来自项目卡（人工/工作台写）和
   项目自己的 agent 产出的结构化 `report`（复用自动化的 `report` 工具）。
3. **答复权在你。** 工作台能看见、能提醒、能排序、能补上下文，但 `decide()` / `answer()` 只能由
   你在页面或飞书上按下。它连自己的审批都不能自己批。

---

## 1. 现状给出的五个事实

设计只依赖代码里已经成立的事实，不假设新的运行时：

| 事实 | 位置 | 对工作台的影响 |
|---|---|---|
| 会话绑定一个 cwd，但内核 `read`/`write`/`bash` 接受绝对路径，不做 cwd 沙箱 | `core/tools/path-utils.ts` `resolveToCwd` | 工作台读别的项目是可行能力，不是缺口 |
| 页面文件路由与 `preview_file` 限制在会话 cwd 内 | `server/artifacts.ts` `resolveWorkspaceFile` | 工作台给别的项目出的报告，要么落在自己工作区，要么加一处例外 |
| 会话索引已跨项目，`list()`/`projects()` 带每个项目的会话数、最后活动时间 | `SessionHost.#index`、`INDEX_TTL_MS = 5s` | 「哪个项目最近动过」零成本可得 |
| 任务契约写在会话 JSONL 的 custom entry，可离线 replay | `server/tasks/store.ts` `TaskStore.replay` | 用过 `task_plan` 的会话，进度是结构化的，不用读正文 |
| 审批是内存态、5 分钟超时、`decide()` 先答生效 | `server/approvals.ts` `ApprovalBroker`、`APPROVAL_TIMEOUT_MS` | 工作台只能「聚合 + 转发」，答复走同一条 `decide()` |
| 飞书只能被动回复，出站只跟会话事件 | `feishu/connector.ts`、`feishu/outbound.ts` | 主动提醒需要一条新的推送路径 |
| 一次自动化运行 = 一个后台会话，结论必须走 `report` | `automation-runner.ts`、`tools/automation.ts` | 项目 digest 的现成管道 |
| 空闲会话 30 分钟回收，但跳过正在运行的会话 | `IDLE_SESSION_TTL_MS`、`#sweepIdle` | 等审批的会话不会被回收（见 5.5） |

---

## 2. 数据

只有一份是状态，其余是派生：

```
cards.json      项目卡，按 pathKey 索引（原子写：tmp + rename）—— 已实现
journal.jsonl   只追加：工作台做过的每个动作与每个判断（S6）
workspace/      工作台自己的工作目录（报告、草稿，S2）
```

```ts
// 已实现：cards.json
type ProjectCard = {
	goal: string;      // 这个项目要达成什么
	stage: string;     // 当前阶段，一句话
	nextStep: string;  // 下一步
	dueAt: number | null;  // 过了这一天，项目读作「到期」
	updatedAt: number;
};

// 规划中的字段，等对应的分片
type Later = {
	blockers: string[];
	allowDispatch: boolean;  // S6：工作台能不能往这个项目派活
	digest?: { at: number; report: AutomationReport; sessionId: string };  // S5
};
```

卡片的写入只有一个入口：`POST /api/v1/workbench/projects`（路径必须在注册表里）。
空卡片（三个字段都空、没有截止日期）等于没有卡片——这是删除一张卡的方式，
否则它会一直让项目显示「进行中」。

**优先级**：`等待审批 > 运行中 > 任务阻塞 > 卡片到期 > 进行中 > 无任务`。
卡片写的 `nextStep` / `stage` 覆盖任务契约推断出来的下一步：你的判断优先于模型的进度。
反过来，卡片不会掩盖一件正在等你的事——审批没答，项目就是「待答复」。

**为什么 `digest` 不写进 `stage`/`nextStep`**：自动结论会错，人工结论是你签过字的。
两者混在一个字段里，一周后你无法判断这条进度是不是模型编的。页面上分开显示，合并在你点
「采纳」时才发生。

**为什么收件箱不落盘**：审批本体只在内存里（`ApprovalBroker.#pending`），板子按需现算；
页面、飞书、工作台看到的是同一份 `pendingInputs()`。壳子用于：飞书推送去重、页面历史、以及工作台复盘
（「今天有三条审批你 3 分钟就批了，可以加白名单」）。壳子永远是 `kind: "note"`，
不能用来答复。

---

## 3. 采集器：`server/workbench-board.ts`

纯函数 + 文件读取，**零模型调用**，返回页面与工作台共用的一个视图。
每个来源都标清楚成本和可信度：

| 字段 | 来源 | 成本 | 可信度 |
|---|---|---|---|
| 项目列表、名称、是否置顶 | `ProjectsStore` | 0 | 事实 |
| 每项目会话数、最后活动 | `SessionHost.projects()` | 0（索引 TTL 5s） | 事实 |
| 运行中的会话 | `HostedSession.isStreaming` | 0 | 事实 |
| 活跃任务契约（标题、进度、当前步骤、阻塞） | 会话 JSONL 里的 task custom entry，`TaskStore.replay` | 读文件；只扫近 7 天动过的会话 | 事实（模型写的，但结构化） |
| 自动化最近结论 | `~/.milo/agent/automations/<id>/runs.jsonl` | 0 | 结构化结论 |
| 待你答复的请求 | `SessionHost.pendingInputs()`（内存） | 0 | 事实 |
| 项目 digest | 上次 `workbench_digest` 的结果 | 一次后台运行 | 建议（S5） |

实现（`server/workbench-board.ts`）只有一个纯函数：

```ts
buildBoard(facts: BoardFacts): WorkbenchBoard
```

`server/workbench-service.ts` 负责凑齐 `facts`：项目注册表、会话列表、待答复请求、
自动化定义，以及**每个项目最近两个会话**的任务契约。任务契约只重放这两个会话的文件，
并按文件 mtime 缓存：重放整库会在每次打开页面时读一遍所有会话文件，而一个十天前的计划
也不说明项目现在在哪。已经 `done` / `cancelled` 的契约不描述项目——一件做完的事不是进度。

`renderBoardForPrompt` 输出 ≤ 2k 字符的紧凑文本（项目、阶段、下一步、阻塞、待答复条数），
超过就按「有阻塞 > 有到期 > 最近动过」截断，并显式写「其余 N 个项目省略」。

---

## 4. 工作台会话

### 4.1 位置

- cwd：`~/.milo/agent/milo-web/workbench/workspace`（自动创建）。
- **不注册进 `projects.json`**，也不出现在侧栏项目列表里：`list()` 会把「不在索引里的已加载会话」
  补进去（`session-host.ts` 的 `for (const hosted of this.#sessions.values())` 分支），
  所以 `SessionHost` 记住 `#workbenchSessionId` 并在 `list()` 里排除它。工作台是页面上的一个视图，不是一个项目。
- 会话 id 存在 `board.json`：重启后 `host.ensure(id)`，拿不到才新建。不新建，是为了让
  「昨天说到哪」不丢；但真正不可丢的是板子。

### 4.2 工具（只有工作台会话注册）

| 工具 | 作用 | 权限 |
|---|---|---|
| `workbench_board` | 读采集后的板子（可带 `project`） | 只读 |
| `workbench_update` | 改项目卡的 `stage`/`nextStep`/`blockers`/`dueAt`；采纳 digest | 只写板子 |
| `workbench_digest` | 在某个项目 cwd 跑一次后台会话，要一份 `report` | 消耗一次运行 |
| `workbench_dispatch` | 往某个项目的会话发一条 prompt | 需要该项目 `allowDispatch` + 审批 |
| `workbench_notify` | 往绑定的飞书会话推一张卡 | 走 6 的推送规则 |

`workbench_*` 用现有的 provider 组合层注册（`server/tools/index.ts` 的
`CORE_EXTENSION_PROVIDERS` 加一项，`create` 里判定「是不是工作台会话」，不是就返回 `null`）。
判定依据是 `HostToolContext` 新增的 `workbench: { enabled: boolean }`，由 `session-host.ts` 在
建 runtime 时给出——不要用 cwd 字符串比较来识别，那是不可靠的隐式约定。

### 4.3 上下文：板子进 system prompt

照 `tools/browser-context.ts` / `tools/automation.ts` 的现有做法，在 `before_agent_start`
追加一段：

- `renderBoardForPrompt` 的结果（最多 2k 字符）；
- 本次时间、飞书是否在线、待答复请求条数、你最近一次打开页面的时间；
- 输出约定：结论写成一行一句；**不要复述板子**；进度只能来自板子或 `digest`，没有就写「未知」，
  不许推断；需要你答复的事写进收件箱，而不是在正文里提问。

放 system prompt 而不是首条消息：不占对话轮次，压缩上下文后仍然生效。

### 4.4 会话生命周期

- 一天一换：`workbenchSessionId` 在跨天后的第一条消息时换成新会话，旧会话留在磁盘（可从板子的
  journal 里找回）。理由：长途会话的上下文膨胀而价值递减，板子已经承担了记忆。
- 轮次预算：工作台回合不超过 30 秒；超过说明它开始爬 transcript 了，那是设计错误，不是性能问题。

---

## 5. 待你答复的请求（核心）

这里的「审批」只指**你自己会话里**的两类东西，与飞书审批（请假、报销）无关：

1. **工具审批**：今天就有。`bash`/`write`/`edit`/MCP 工具在执行前等一个决定，
   语义是 `once` / `session` / `always` / `deny`（`contract/api.ts` `approvalDecisionSchema`）。
2. **提问**：`ask_user_question`，以后做。语义是「选一个选项」或「填一段文字」。

两者在工作台眼里是同一个东西：**有人在工作，卡住了，等你一句话。**

### 5.1 统一形状

```ts
// contract/inputs.ts
const pendingInputBase = {
	id: z.string(),
	sessionId: z.string(),
	projectPath: z.string(),
	sessionTitle: z.string(),
	createdAt: z.number(),
	/** 到期时间；approval 是 5 分钟，question 由调用方给 */
	deadlineAt: z.number().optional(),
};

export const pendingInputSchema = z.discriminatedUnion("kind", [
	pendingInputBase.extend({
		kind: z.literal("approval"),
		toolName: z.string(),
		toolCallId: z.string(),
		args: z.unknown(),
	}),
	pendingInputBase.extend({
		kind: z.literal("question"),
		question: z.string(),
		options: z.array(z.object({ id: z.string(), label: z.string(), detail: z.string().optional() })).max(6),
		allowText: z.boolean(),
	}),
]);
```

形状统一的意义：收件箱、飞书卡片、推送去重、journal 都只认 `PendingInput`，
将来加第三类（比如「计划需要确认」）不改上层。

### 5.2 来源一：工具审批（已有）

`ApprovalBroker` 已经有全部需要的钩子：`pending()`、`decide()`、`ApprovalHooks.onAsk/onResolved`。
现在缺的只是**一个跨会话的视角**：

```ts
// session-host.ts
/** 所有已加载会话里等待用户答复的请求，按到期时间升序。 */
pendingInputs(): PendingInput[];
```

实现是遍历 `#sessions` 调 `broker.pending()`，映射成 `PendingInput`（补上 cwd、项目名、标题）。
不要用 `snapshot()`：它会把整份消息投影算一遍（`#apply` 之后的状态拷贝），在工作台视图里
每 5 秒轮询一次是浪费。

### 5.3 来源二：`ask_user_question`（未来，先留位）

与 `ApprovalBroker` 同构的一个 `QuestionBroker`：pending map + 超时 + hooks，
工具在 `exec` 里 `await broker.ask(question)`。它要满足与审批完全相同的四条不变量（5.5）。
工作台侧**不需要改**：只要 `pendingInputs()` 也读它，收件箱和飞书卡片就自动支持提问。

反过来说，`ask_user_question` 的实现者必须读这一节，否则会话被回收、请求消失、工作台看不见。

### 5.4 聚合与事件

- 全局 SSE 增加一条 `HostEvent`：`{ kind: "pending_input_changed", sessionId, delta: "added" | "resolved" }`。
  页面收到后只重拉 `GET /api/v1/inputs`，不改本地状态机——与既有 `automation_changed` 同一套路。
- 触发点：`ApprovalBroker` 的 `hooks.onAsk` / `onResolved`（已有），接在 `SessionHost` 构造
  broker 的地方，转发成 `broadcastGlobal`。
- 不做轮询：页面不再定时拉收件箱；只在 SSE 建连时拉一次（与自动化列表一致）。

### 5.5 不变量（写进代码注释，测试逐条覆盖）

1. **答复只来自人。** 工作台没有 `decide`/`answer` 工具；它只有 `workbench_notify`。
2. **先答生效。** 页面、飞书、工作台视图答同一个 id，`decide()` 返回 false 的一方看到「已在别处处理」。
   现有 `handleAction` 已经如此（`feishu/connector.ts`）。
3. **请求属于会话，不属于聊天窗口。** 飞书卡片带 `sessionId`，答复时
   `hostedFor(action.sessionId)` 找回会话；工作台群转发的卡片也带原会话 id。
4. **等待中的会话不被回收。** 工具调用阻塞时 turn 仍在 streaming，`#sweepIdle` 会跳过
   `isStreaming` 的会话，所以 `IDLE_SESSION_TTL_MS`（30 分钟）不会把审批等掉。
   `ask_user_question` 也必须保持这一点（不要先把 turn 结束再等答案）。
5. **超时是拒绝，不是消失。** `APPROVAL_TIMEOUT_MS` 到点回 `deny`，收件箱标记 `expired`，
   工作台可以提醒「刚才那条超时了，要不要重跑」，但不能复活它。
6. **后台运行不产生审批。** 自动化在 `unattended` 模式下越权立即拒绝并写原因
   （`#unattendedBlock`），不会挂 5 分钟等一个没人看的卡。工作台派出的活也走这条。
7. **聚合不缓存成权威。** `pendingInputs()` 每次现算；板子里的 `inbox` 只是壳子。
8. **一个请求只推一次。** 推送前在 `board.inbox` 记 `notifiedAt`；飞书重投被 `Dedupe` 丢弃，
   工作台自己的提醒靠这个字段幂等。
9. **审批的语义不被工作台改写。** `once`/`session`/`always` 的落点仍是原会话与原工作区，
   工作台不能把「always」降级成「session」。

### 5.6 展示与答复

| 位置 | 内容 | 答复 |
|---|---|---|
| 页面收件箱（工作台视图） | 全部待答复，按到期升序；每条显示项目、会话标题、工具/问题、参数摘要、倒计时 | 直接点四个决定或选选项 |
| 原会话的输入条 | 不变（现有 `ApprovalBar`） | 不变 |
| 飞书原群 | 不变（现有审批卡） | 不变 |
| 工作台飞书群 | 只在「无人值守 + 快超时」时推一张汇总卡 | 带原会话 id，点了等价于在原会话答 |

**为什么默认不把每条审批都推到飞书**：审批密集时（一次重构十几个 `edit`）推送会变成噪音，
你会关掉它。规则是：页面在 90 秒内有过心跳（SSE 有订阅者）就不推；没有订阅者且剩余时间
不到 2 分钟，推一次汇总（「3 条待批：2 个 write、1 个 bash」）。

### 5.7 与「完全访问」的关系

工作区打开 `fullAccess` 后不再产生审批（`ApprovalBroker.fullAccess()`），收件箱随之清空。
这在工作台视图里要显式写出来：「pi 项目已开启完全访问，审批不会再出现在这里」。
不写，用户会以为工作台坏了。

---

## 6. 进度：digest 拉取，不爬取

`workbench_digest(projectPath)` → `AutomationRunner` 式的一次后台运行：

- cwd = 目标项目；新会话，不抢页面当前会话（`createBackground` 的既有语义）；
- prompt 模板：`过去 7 天这个项目动过 N 个会话（标题列表）。读仓库当前状态与最近改动，
  输出 report：阶段、下一步、阻塞。不要复述 commit，不要提建议清单。`
- 复用 `report` 工具与 `runs.jsonl` 记录；结论写进 `ProjectCard.digest`，**不动人工字段**；
- 权限默认 `readOnly` 档，与自动化一致。

**为什么不爬 transcript**：一个项目一周可能有几十个会话、几十万 token。爬取的成本不可控，
结论还不可核对。让项目自己的 agent 在它自己的 cwd 里看一眼，成本一次 2–5 万 token，
结论有 `report` 结构，能和你写的卡对照。

触发：工作台主动调、或每天一次定时（复用 `AutomationScheduler`，`cwd` 为工作台工作区、
prompt 里列出需要 digest 的项目）。

---

## 7. 提醒：三档

| 档 | 触发 | 通道 | 频率 |
|---|---|---|---|
| 立刻 | 待答复请求即将超时且页面没人；项目卡 `dueAt` 已过；项目卡新增 `blockers` | 飞书卡 + 页面角标 | 每条最多一次，同类合并 |
| 定时 | 早上一条汇总（待答复、今天到期、昨天各项目结论）、晚上一条回顾 | 飞书卡 | 每天 1–2 条 |
| 静默 | 其余（digest 更新、普通失败、自动化成功） | 只进页面 | — |

硬规则（模型不参与判断，代码实现）：

- 静默时段（默认 22:00–08:00）只允许「立刻」档，且合并成一条；
- 同一 `dedupeKey`（`kind + projectPath + hash(payload)`）24 小时内只推一次；
- 推送失败进 `journal.jsonl`，在页面上显示「上次提醒没发出去」，不静默重试到底。

---

## 8. 派活：`workbench_dispatch`

```ts
workbench_dispatch({
	project: string,                       // pathKey 或项目名
	instruction: string,                   // 一句话任务
	mode: "existing" | "background",       // 复用最近的会话，或新开一个后台会话
	sessionId?: string,                    // mode=existing 时可指定
})
```

- 项目卡 `allowDispatch: false`（默认）→ 直接拒绝并给出修复动作（「在项目卡上打开派活」）；
- 走一次审批（工具名 `workbench_dispatch`），拒绝原因写进 journal；
- `mode: "existing"` 且会话正在运行 → 用 `prompt(text, [], "followUp")` 排队，不打断；
- `mode: "background"` → `createBackground`，按自动化的并发槽计数（全局 2），超出排队；
- 结束把 `report` 写回 `ProjectCard.digest`，并进 journal。
- **工作台不派给自己**，也不在派活后自己跟进追问（追问由下一轮 digest 或你发起）。

---

## 9. 接口

```
GET   /api/v1/workbench/board                 采集后的板子（已实现：项目、待答复、自动化、焦点）
PATCH /api/v1/workbench/projects/:pathKey     改项目卡（stage/nextStep/blockers/dueAt/allowDispatch）
POST  /api/v1/workbench/projects                 写一张项目卡（已实现）{ path, card }
POST  /api/v1/workbench/projects/:pathKey/digest   跑一次 digest（202，S5）
POST  /api/v1/workbench/projects/:pathKey/adopt-digest  采纳 digest 到人工字段
POST  /api/v1/workbench/session               确保工作台会话已加载，返回快照
GET   /api/v1/inputs                      全部待答复请求（跨会话）
POST  /api/v1/inputs/:id/decide            { decision } 仅 approval（已实现）
POST  /api/v1/inputs/:id/answer            { optionId } | { text } 仅 question
POST  /api/v1/workbench/inbox/:id/dismiss      只是让壳子离开收件箱，不影响会话
GET   /api/v1/workbench/journal?before=        分页读 journal
```

全局 SSE（`GET /api/v1/events`）新增：

- `{ kind: "pending_input_changed", sessionId, delta }`
- `{ kind: "workbench_changed", reason: "board" | "digest" | "dispatch" | "notify" }`

---

## 10. 界面

设计稿：`design/workbench-variants.html`（「焦点」版已实现，另一版是全览备选）。

页面结构与现有 `Workspace` 一致：左会话栏、中间白色内容岛、右侧功能区。工作台是侧栏里的
一项（图标 + 「工作台」），进去后内容岛换成工作台视图，**不新开窗口**；会话栏标题变成
「工作台」，左边的返回箭头回到对话。

已实现的内容，从上到下：

1. **深色焦点卡**（一屏只有这一块深色）：正在跑、并且正在等你答复的那一件事。项目名 +
   正在做的动作 + 已跑时长；右侧圆环是这次审批剩下的时间；卡上唯一的按钮打开收件箱。
2. **三张小卡**：等你答复、今天到期、下一次定时。数字大、标题小，深浅只靠灰阶。
3. **「项目」与「定时任务」两张面板**：项目一行两项（名字 + 状态胶囊，下一行是下一步或
   最近活动），悬停出现铅笔，打开项目卡编辑器（目标 / 阶段 / 下一步 / 截止日期）；
   定时任务一行是时刻 + 名称与频率 + 上次结果。
4. **信封**：右上角 32px 的圆形按钮，有内容时带红色计数；点开是 356px 浮层，审批与提问
   同列，底部写「飞书里也能答，先答生效」。清空后显示「没有等你的事」。
5. **输入框**：底部常驻一行，`⌘K` 聚焦。工作台的输入是「问一句」，所以只有一行、圆角、
   无边框；回车后把文字交给对话页的输入条并切过去（工作台会话还没有，先这样承接）。

实现约定（照现有界面的写法）：

- 颜色走 token（`bg-surface`、`text-muted-foreground`、`text-destructive-text`），不写十六进制；
  深色卡与圆环是仅有的例外，它们本来就是那块材质。
- 卡片是 `0.5px` 描边 + 一层很浅的投影，分割线用内阴影，不用 `border`。
- 状态胶囊由 `WorkbenchTone → 类名` 一处映射，新增状态只改那张表。
- 项目行两项而不是一行三列：窄窗口下名字与下一步都能读，不需要横向挤压。
- 数据只有一个来源：`GET /api/v1/workbench/board`。页面按 `workbenchVersion` 重拉一次，
  这个版本号由全局 SSE 的 `pending_input_changed` / `sessions_changed` / `session_status` /
  `automation_changed` 推动，没有轮询。
- 答复是乐观的：点下去先把行从队列里去掉，服务端答了再重拉。服务端拒绝（已超时、已在别处答）
  时，重拉会把行带回来，而不是让页面假装已经处理。

放弃的做法：收件箱作为默认一律（占版面、把「今天要干什么」挤成次要信息）、
衬线体版式（像杂志而不像工具）。

---

## 11. 分片

每一片独立可用、独立验收。

| 片 | 内容 | 验收 |
|---|---|---|
| S1 ✅ | `workbench-board.ts` + `workbench-service.ts` + `workbench-store.ts` + `GET /board` + 项目卡编辑 | 对现有 5 个项目，一次请求返回真实的活动、任务契约、待答复、卡片；零模型调用；12 条采集规则与 4 条存储用例 |
| S2 | 工作台会话 + `workbench_board`/`workbench_update` + board 注入 + `WorkbenchView` 接真数据 | 视图已就绪（假数据），换成 `/board` 后问「哪个项目卡住了」，回答只依据注入的板子；`list()` 不出现工作台会话 |
| S3 ✅ | `pendingInputs()` / `decideInput()` + `POST /inputs/:id/decide` + `pending_input_changed` + 信封 | 已验：metric-core 的 write 在板子上出现（`waiting: 1`，`focus.kind: approval`），从 `/inputs/:id/decide` 答 `once` 后文件被写出、板子回到 `waiting: 0` |
| S4 | `QuestionBroker` + `ask_user_question`（若该工具尚未落地，先只做 broker 与测试） | 提问出现在同一个收件箱；超时与「先答生效」两条不变量有测试 |
| S5 | `workbench_digest` + 每天一次定时 + 推送三档 + `workbench_notify` | 早上收到一条汇总；静默时段只合并不连发；页面没人时审批将超时推一次 |
| S6 | `workbench_dispatch` + `allowDispatch` + 结果回流 | 未开启的项目直接拒绝并给出修复动作；派活结束 digest 更新；journal 可查 |

---

## 12. 已知边界

- **应用没运行就没有工作台**（与自动化一致）。飞书长连接在进程里，进程不在就没有提醒。
- **审批不跨进程**：进程退出时 `ApprovalBroker.close()` 把挂起的请求全部 `deny`，
  收件箱里的壳子会变成 `expired`。这是内核行为，不打算改。
- **`pendingInputs()` 只看得见已加载会话**。会话被回收后它没有挂起请求（因为回收前就已经 deny 了），
  但反过来也意味着：不能靠工作台「保住」一个不活跃的会话。
- **进度没有事实来源时就是空的**：没写过项目卡、没跑过 digest，工作台会如实显示「未知」。
  这是设计上愿意付出的代价——宁可空白，也不要编。
- **`preview_file` 仍是 cwd 受限**：工作台出的跨项目报告要落在它自己的工作区；如果要让它直接
  预览别的项目的文件，得单独给一处例外，v1 不做。
- **面板 12 个会话的上限**（`MAX_ACTIVE_SESSIONS`）与工作台派活的并发槽（2）是两套预算，
  派活不会挤掉你在页面上开着的会话，但会让后台运行排队。
- **工作台不做多 agent 协商**：它和项目 agent 之间只有「report 进板子」一条通道，没有自由对话。

---

## 13. 取舍一览

| 决定 | 为什么 |
|---|---|
| 板子落盘，会话一天一换 | 上下文会膨胀，板子不会；记忆必须是可 diff 的文件 |
| 人工字段与 digest 分开 | 自动结论会错，混在一起就无法信任 |
| 进度靠 digest 拉取，不爬 transcript | 成本可控，结论可核对 |
| 审批只聚合、不代答 | 误批一次可能改错文件，代价不对称 |
| 收件箱优先，看板其次 | 打开工作台的真实动机是「什么卡住了」 |
| 推送三档 + 页面心跳判定 | 主动性最贵的成本是你的注意力 |
| 工作台不注册为项目 | 它没有「这个仓库里的代码」这类语义，混进项目列表会误导 |
| `PendingInput` 一开始就分 approval/question | `ask_user_question` 已在计划里，收件箱不重写 |
| 派活默认关闭 | 跨项目写权限是最大的风险面，逐项目开 |

---

## 14. 文件清单

已经落地：

```
src/contract/workbench.ts              Zod：Board / Project / Input / Automation / Focus
src/server/workbench-board.ts          采集规则（纯函数）+ summarizeArgs
src/server/workbench-board.test.ts     12 条规则用例
src/server/workbench-store.ts          项目卡（cards.json，原子写）
src/server/workbench-store.test.ts     4 条存储用例
src/server/workbench-service.ts        凑 facts：注册表、会话、任务重放、待答复、自动化
src/web/lib/useWorkbench.ts            拉板子 + 乐观答复 + 失败回滚
src/web/lib/useTick.ts                 倒计时时钟（信封与焦点环共用）
src/web/components/WorkbenchView.tsx   焦点卡、三张小卡、两张面板、空态、骨架、输入框
src/web/components/WorkbenchInbox.tsx  圆形信封 + 待答复浮层，四个决定真的落库
src/web/components/WorkbenchCardDialog.tsx  项目卡编辑器（目标 / 阶段 / 下一步 / 截止）
design/workbench-variants.html         设计稿
```

改动（接线）：`contract/api.ts` 的两条 `HostEvent`；`server/session-host.ts` 的
`pendingInputs` / `decideInput` / `taskOf` 与 broker 的双向事件；`server/main.ts` 的两条路由；
`web/store.ts` 的 `workbenchVersion`；`web/App.tsx` 的 SSE 分发；`web/api.ts` 的两个请求；
`web/components/Workspace.tsx` / `Sidebar.tsx` 的视图入口。

待做（服务端）：

```
src/contract/workbench.ts      Zod：ProjectCard / InboxItem / Board / 请求与响应
src/contract/inputs.ts         Zod：PendingInput（approval | question）
src/server/workbench-store.ts  board.json 原子写、journal.jsonl 追加
src/server/workbench-board.ts  采集器 + system prompt 渲染（纯函数）
src/server/workbench-service.ts 路由背后的编排：确保会话、digest、派活、推送
src/server/question-broker.ts  （S4）与 ApprovalBroker 同构的提问 broker
src/server/tools/workbench.ts  workbench_* 五个工具 + before_agent_start 注入
src/web/lib/useWorkbench.ts    拉取 + SSE 刷新
```

- `server/session-host.ts`：`#workbenchSessionId`、`createWorkbench()`；`pendingInputs()` 与
  `decideInput()` 已实现；`list()` 排除工作台会话。
- `server/tools/index.ts`：注册 `workbench` provider。
- `server/tools/types.ts`：`HostToolContext` 增加 `workbench`、`inputs`。
- `server/main.ts`：10 条路由 + 两个 SSE 事件。
- `contract/api.ts`：`hostEventSchema` 增加两项。
- `server/feishu/connector.ts`：`push()`（主动发卡）、工作台群订阅全部会话的 `approval` 事件、
  `card.ts` 增加汇总卡与提问卡。
