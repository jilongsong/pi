# 自动化任务（定时 cron）设计

目标：让 `milo-web` 的 agent 能在没有用户输入的时候工作，同时不打扰、不失控、不骗人。

借鉴：ChatGPT Tasks / Siri 的一键预设与"仅一次"、GitHub Actions 的手动触发与并发策略、Zapier 的连续失败自动暂停与运行日志、iOS 快捷指令的"运行前先问我"、Linear 的收件箱与状态点。

---

## 0. 三条边界

1. **调度器只回答"什么时候该跑"**，不碰会话、不碰 prompt、不碰 UI。它在代码里是一个纯函数加一个定时器。
2. **一次运行 = 一个普通会话**。不引入新的内容容器：侧栏会话列表、transcript、成本、导出、分支全部复用。自动化只决定"谁发起"。
3. **主动性必须有礼貌**：默认只读、默认不通知、默认不重复、失败必须可解释。

第 3 条是体验的分水岭。调度跑通只是底线，下面每一个"可解释"都在服务这条原则。

---

## 1. 时间模型

### 1.1 两种计划

```ts
type Schedule =
  | { kind: "cron"; expr: string; timeZone: string }   // 5 字段：分 时 日 月 星期
  | { kind: "once"; at: number };                       // 绝对时间，跑完自动停用
```

- 不支持秒字段。秒级循环对"个人 agent"没有意义，只会制造重叠。
- `timeZone` 在创建时取 `Intl.DateTimeFormat().resolvedOptions().timeZone`，之后可改。存储的是计划，展示的是绝对时间。
- cron 支持 `*`、`*/n`、`a-b`、`a,b`、数字；不支持 `MON`、`@daily`、`?`、`L`。校验失败返回中文原因，UI 直接显示。

### 1.2 下一次运行：纯函数

```ts
parseCron(expr: string): { minute: number[]; hour: number[]; day: number[]; month: number[]; weekday: number[] } | { error: string }

nextRunAfter(spec: CronSpec, after: number, timeZone: string): number | null
```

算法（分层推进，不是逐分钟暴力扫）：

1. 用缓存的 `Intl.DateTimeFormat` 取出 `after` 在目标时区的墙上时间字段（年/月/日/时/分）。
2. 从"下一分钟"开始，按 **日** 推进候选（上界 4 年，覆盖 `2/29`）：先查 `month`、`day`、`weekday`；不匹配就跳到下一天。
3. 匹配的日里，取第一个满足约束的 `hour` 与 `minute`，组成墙上时间。
4. 把墙上时间反解成绝对时间戳：先 `Date.UTC(...)`，再用该时区的偏移修正，并**回验**"这个时间戳在目标时区格式化回来是否等于想要的墙上时间"。
5. DST 处理：墙上时间不存在（春季跳过的 53 分钟）→ 顺延到第一个存在的分钟；墙上时间出现两次（秋季）→ 取较早的那个，且保证同一预定点只跑一次。
6. 返回 `null` 表示永不触发（如 `0 0 30 2 *`），保存时直接报错。

复杂度是"天数 × 少量字段检查"，不是"分钟数"；4 年上界是 1461 次，最坏也在毫秒级。

**为什么不用 `node-cron` / `croner`**：仓库没有任何 cron 依赖；真正的难点是时区与 DST，而不是字段匹配，自研能把行为写进测试（本文件第 1.3 节的用例）。约 150 行 + 表驱动测试。

**为什么不用 `setInterval(每 N 分钟)`**：它按流逝时间走，不按墙上时间走。夏令时、休眠唤醒、系统改时间都会漂，而且永远算不出"每天 09:00"。

### 1.3 时间层的测试用例

| 用例 | 期望 |
|---|---|
| `0 9 * * *`，UTC，08:59 | 09:00 同一时刻 |
| `0 9 * * 1-5`，`Asia/Shanghai`，周五 09:00 | 下周一 09:00 |
| `*/30 * * * *`，now=10:05 | 10:30 |
| `0 2 * * *`，`America/New_York`，2025-03-09（DST 开始，02:00 不存在） | 顺延到 03:00 |
| `30 1 * * *`，`America/New_York`，2025-11-02（DST 结束，01:30 出现两次） | 只对应一个时间戳，且该预定点不重复触发 |
| `0 0 29 2 *`，after=2025-03-01 | 2028-02-29 |
| `0 0 30 2 *` | `null` + 保存时报错 |
| `61 * * * *` / `* * *` | 校验错误 |
| `once` 且 `at <= now` | 创建时拒绝 |

---

## 2. 一次运行的生命周期

```
queued ──> running ──> ok
   │            ├──> failed      (模型/工具错误)
   │            ├──> aborted     (用户停止 / 超时 / 应用退出)
   │            └──> attention   (跑完了，但需要用户看一眼)
   ├──> skipped    (重叠 / 静默时段 / 超限 / 未被信任)
   └──> expired    (排队期间被更新的计划取代)
```

- `attention` 是**结果状态**，不是运行状态：运行成功，但 `report` 声明需要关注。它驱动收件箱与通知。
- `skipped` 一定带 `reason`，枚举化：`overlap` / `quiet-hours` / `daily-limit` / `cost-limit` / `disabled` / `workspace-missing`。UI 直接渲染成人话。
- 每次运行记录：`id, automationId, scheduledAt, status, reason?, sessionId?, startedAt, finishedAt?, durationMs?, cost?, tokens?, report?, error?`。

### 2.1 触发策略（每个自动化独立）

| 策略 | 取值 | 默认 | 说明 |
|---|---|---|---|
| `overlap` | `skip` / `queue` / `replace` | `skip` | 上一次还在跑时怎么办。`replace` 先 abort 旧的（GitHub Actions 的 concurrency 语义）。 |
| `catchUp` | `none` / `once` | `once` | 进程没开导致错过时，启动后是否补一次。 |
| `misfireGraceSeconds` | 120–3600 | 600 | 超过宽限期就不补，记为 `skipped(missed)`。 |
| `quietHours` | `{ start, end }` 或 null | null | 落在静默时段：`skip` 或 `defer` 到时段结束。 |

### 2.2 并发与配额

- 全局后台并发 2 个（每个运行占一个 runtime，`MAX_ACTIVE_SESSIONS` 是 12，给页面留余量）；每个自动化最多 1 个。
- 超出全局并发 → `queued`，由调度器在槽位释放时唤醒（不是丢弃）。队列上界 20，超出记 `skipped(queue-full)`。
- 每日运行次数上限（默认 50）与每日成本上限（默认 $2，可关）：超限记 `skipped(daily-limit)`，当天不再尝试，UI 显示"今日已达上限"。
- 连续 3 次 `failed` → 自动停用并写入 `pausedReason: "failures"`，列表显示「已因连续失败暂停」+「重新启用」（Zapier 行为）。手动成功的"运行一次"不清零计数，成功的定时运行清零。

- 并发计数由 runner 负责，从"已派发"开始算（会话还没建好也算一个槽），所以 `overlap: queue` 的排队项在一个槽空出来时就能启动，而不是等所有运行结束。`aborted`（用户停止）既不算成功也不算失败，不改连续失败计数；超时记 `failed`，算一次失败。

### 2.3 幂等

运行 id 由 `automationId + scheduledAt` 决定。重启后：`nextRunAt` 已持久化，且运行记录里有该预定点就不再触发。不依赖"记得自己跑过"。

---

## 3. 运行内容：prompt、约定、记忆

### 3.1 一个运行 = 一个会话

`SessionHost.createBackground(cwd)` 新建会话但**不设置 `#currentId`**（后台运行不能抢走页面正在看的会话）。创建后立即 `setSessionName(automation.name)`，侧栏马上有可读标题。会话落盘后自然出现在 `SessionManager.list`，无需改动列表逻辑。

### 3.2 首条用户消息

就是 `automation.prompt`，做模板替换：

| 变量 | 值 |
|---|---|
| `{{now}}` | 本次计划时间的可读形式 |
| `{{lastRun}}` | 上次运行结束时间，没有则"从未运行" |
| `{{workspace}}` | 工作目录 |
| `{{automation}}` | 自动化名称 |

保留为普通用户消息（不是系统注入），这样用户可以点开"编辑并重发"手动救场，也可以分叉。**好用的自动化一定会被用户手动修**，这条决定了它必须是普通消息。

### 3.3 运行约定走 system prompt

照 `tools/browser-context.ts` 的现有模式，加一个 `automation-run` provider，在 `before_agent_start` 追加一段，内容：

- 本次是自动触发的第 N 次运行，计划时间、触发原因（定时 / 手动）。
- 上次运行的结论（一行），最近 3 次结论（每行一条）。
- 输出约定：**必须调用 `report` 工具**（见 3.4）；不要复述约定；不要在正文里解释"我正在执行自动化"；没有新内容就用一句话说明并 `status: "ok"`。
- 工具权限提示：只能使用被授权的工具；被拒绝时不要重试同一路径，改为在 `report` 里说明需要什么权限。

放在 system prompt 而不是首条用户消息，原因：不进 transcript、不占对话轮次、压缩上下文后仍然生效。

### 3.4 `report` 工具：把结论结构化

```ts
report({
  status: "ok" | "attention" | "failed",
  title: string,                    // 一行标题，列表里显示
  summary: string,                  // 2-3 句结论
  items?: string[],                 // 可执行的下一步，最多 5 条
  nextRunHint?: string,             // 给用户看的"下次建议"
})
```

- 只有自动化会话注册这个工具（provider 判空返回 `null`，普通会话看不到它）。
- 运行记录的 `report` 字段直接来自工具参数，收件箱、通知、列表、记忆全都用它，**不解析自然语言**。
- 兜底：模型没调用时取最后一条 assistant 文本的首行 + 前 200 字，`status: "ok"`，并标 `reportSource: "fallback"`。这个标记本身是质量指标：fallback 比例高说明 prompt 需要改。

### 3.5 记忆：`state.md`，由 runner 写

`~/.milo/agent/automations/<id>/state.md`，每次运行结束后追加一行：

```
- 2025-12-12T09:00+08:00 ok 依赖更新检查 — 3 个次要版本可用，无需处理
```

保留最近 50 行，下次运行把最后 3 行注入 system prompt。

**为什么不让 agent 自己写**：那要求把 agent 目录加进它的写权限，扩大了一个只读自动化能碰的范围；而 runner 拿到的 `report` 已经包含所需信息。需要更复杂记忆的自动化应该在**工作区里**写文件（那是它被授权的范围），而不是在系统目录。

**为什么不复用同一个会话**：上下文会跨天膨胀、模型会看到早已过期的结论、成本不可控。新会话 + 摘要记忆，得到"有连续性但便宜"的运行。

---

## 4. 权限：三档，创建时选择

| 档位 | 允许 | 用途 |
|---|---|---|
| `readOnly`（默认） | `READ_ONLY_TOOLS` 白名单 | 摘要、巡检、监控、日报 |
| `workspace` | 只读 + `write`/`edit`/`bash`，但 `bash` 里命中危险命令仍拒绝 | 修格式、跑测试、更新依赖 |
| `fullAccess` | 不询问 | 用户明确要求的无人值守任务 |

实现：`ApprovalBroker` 增加 `unattended` 模式与 `allowedTools`。未授权的工具**立即拒绝并给出原因**，而不是像页面那样挂 5 分钟再拒绝：

```
该自动化未获授权执行 write。可在自动化设置里授权，或选择"以完全访问运行一次"。
```

拒绝原因写进运行记录，UI 在失败行给出修复动作（一键改档或一键重跑）。这比"失败了但不知道为什么"有用得多。

`fullAccess` 档创建时要二次确认，列表里标红。

---

## 5. 调度器

```ts
class AutomationScheduler {
  start()        // 加载定义 -> 补跑判定 -> arm()
  tick()         // 幂等：处理所有 <= now 的到期项，然后 arm()
  arm()          // 取最近 nextRunAt，setTimeout(clamp(delay, 0, 24h))
  reload()       // 定义变更后重算
  stop()
}
```

具体规则：

- **一个定时器**，指向最早到期项。不用每任务一个 `setInterval`。
- **clamp 24 小时**：`setTimeout` 延迟上限 2147483647ms，超过会立刻触发并进入忙循环。
- **每次 fire 重新读 `Date.now()`**，不信任定时器准点：休眠唤醒后定时器可能一次性补发。
- **`tick()` 幂等且可外部调用**：定时器、SSE 建连、启动各调一次。笔记本合盖后用户回到页面，SSE 一建连就补跑，不必等下一个定时器。
- **定义变更即重算**：只有 `schedule`/`timeZone`/`enabled` 变化才改 `nextRunAt`；改 prompt 不动时间。
- **同步阻塞的写入串行化**：`automations.json` 用 tmp + rename 原子写；运行记录 append-only JSONL。

`HostEvent` 增加 `{ kind: "automation_changed"; id?: string; reason: "created" | "updated" | "deleted" | "run" | "scheduler" }`，页面按需刷新（弹窗列表、运行历史、角标）。

---

## 6. 数据

```
~/.milo/agent/automations.json               # 定义（单文件，原子写）
~/.milo/agent/automations/<id>/runs.jsonl    # 运行事件，只追加
~/.milo/agent/automations/<id>/state.md      # 记忆摘要，runner 维护
```

```ts
type Automation = {
  id: string;
  name: string;
  cwd: string;
  enabled: boolean;
  pausedReason?: "failures" | "user";
  schedule: Schedule;
  prompt: string;
  /** 权限档 */
  access: "readOnly" | "workspace" | "fullAccess";
  tools: string[];                        // readOnly 档下的额外白名单
  model?: { provider: string; id: string };
  thinkingLevel?: ThinkingLevelName;
  maxRunMinutes: number;                  // 默认 10
  dailyRunLimit: number;                  // 默认 50，0 = 不限
  dailyCostLimitUsd: number;              // 默认 2，0 = 不限
  overlap: "skip" | "queue" | "replace";
  catchUp: "none" | "once";
  misfireGraceSeconds: number;
  quietHours?: { start: string; end: string };   // "22:00" / "08:00"
  quietPolicy?: "skip" | "defer";
  nextRunAt: number | null;               // 持久化，不靠推导
  lastRun?: { id; status; startedAt; finishedAt?; sessionId?; cost? };
  createdAt: number;
  updatedAt: number;
};
```

`nextRunAt` 落盘而不是每次推导：进程关掉再打开时，`nextRunAt < now` 就是"错过"，UI 才能显示"9:00 那次没跑"。

---

## 7. 接口

```
GET    /api/v1/automations                     { automations, scheduler: { nextFireAt, running, queued, startedAt } }
POST   /api/v1/automations                     create（校验 schedule，计算 nextRunAt）
PATCH  /api/v1/automations/:id                 局部更新；schedule/enabled 变化时重算
DELETE /api/v1/automations/:id                 同时归档运行记录（不删会话）
POST   /api/v1/automations/:id/run             立即运行一次（202），权限校验同定时运行
POST   /api/v1/automations/:id/stop            停止正在进行的运行
GET    /api/v1/automations/:id/runs?before=    分页运行历史（20 条）
POST   /api/v1/automations/preview             { expr, timeZone } -> { next: number[5], describe, error? }
```

`preview` 是必须的：让 UI 显示"下次：明天 09:00（14 小时后）"而**不在前端复制一份 cron 逻辑**。`describe` 也由服务端生成。

---

## 8. 界面

### 8.1 入口

侧栏「自动化任务」（现在是 `即将支持` 占位）→ 主内容区切换到 `AutomationsView`，会话列表保持不变。不改窗口，不弹第二个侧栏。

### 8.2 信息架构

```
┌ 自动化 ─────────────────────────────┬ 详情 ──────────────────────────────┐
│ ● 每日站会摘要      每天 09:00      │ 每日站会摘要            [开关]     │
│   下次 明天 09:00   上次 成功       │ 下次运行  明天 09:00（14 小时后）   │
│ ● 依赖巡检          每 6 小时       │ [运行一次]  [更多 ▾]               │
│   下次 14:00        上次 无变化     │                                     │
│ ○ 周报              每周五 18:00    │ 计划  预设 [每天][工作日][每周]...  │
│   已暂停（连续失败）                │       09:00  Asia/Shanghai          │
│                                     │       下次 5 次：明天/后天/...      │
│ + 新建自动化                        │ 任务  [多行 prompt]  从会话导入     │
│                                     │ 权限  模型 / 思考 / 超时 / 配额     │
│                                     │ 运行  状态 时间 耗时 成本 会话      │
└─────────────────────────────────────┴─────────────────────────────────────┘
```

列表排序：需要关注（`attention`、失败、已暂停）在前，然后按 `nextRunAt` 升序，停用的排最后。

### 8.3 表单：双向的时间编辑

- 预设 chip：每天 / 工作日 / 每周 / 每月 / 每 N 分钟 / 仅一次。点选生成 cron 或 `once`。
- 高级：直接写 cron 表达式；下方实时 `preview`，显示人话描述 + 未来 5 次时间，错误时禁用保存。
- 反向：粘贴一个 cron 表达式后，识别出属于哪个预设，chip 高亮；识别不出就显示"自定义"。

### 8.4 让自动化"被创建得容易"

- 空状态给 3 个模板：每日站会摘要、每周依赖检查、每小时 CI 失败排查（点一下填好 prompt 与建议计划）。
- **任意用户消息的操作菜单加「设为自动化」**：用该消息文本预填 prompt，从这一步开始创建。用户最想自动化的东西，往往就是刚刚手动做过一次的那件事。
- 保存前显示一行摘要："每天 09:00 在 `~/code/app` 以只读权限运行，预计每次 1-2 分钟。"

### 8.5 运行历史

表格行：时间、状态点、耗时、成本、`report.title`、操作（打开会话 / 重跑 / 复制错误）。失败行显示原因与修复动作；`skipped` 行显示原因（"与上一次运行重叠"、"在静默时段"）。点击行展开 `report.summary` 与 `items`。

### 8.6 通知：默认安静

- `status: "attention"` → 应用内 toast（`ui/components/toast.tsx` 已存在但没挂 Provider，需要接上）+ 侧栏「自动化」角标。
- 普通成功（`ok`）→ 只有列表里的状态点，不打扰。
- 失败 → toast（因为没人知道就等于没跑）。
- 桌面端：`milo-desktop` 增加 IPC → Electron `Notification`；网页端降级为 `document.title` 前缀。**同一批完成的运行合并成一条通知**（"3 个自动化已完成，1 个需要你处理"），不要连发三条。

---

## 9. 已知边界（写进 README）

- 应用没运行就不跑；启动时只补宽限期内（默认 10 分钟）的漏跑，其余记为 `skipped(missed)`。
- 启动时把上一次进程留下的 `running` 记录收尾为 `aborted`（原因：应用退出时这次运行没有结束），否则列表会一直显示"运行中"，当日配额也会把它算进去。
- 等待队列只在内存里：进程退出时排队项随之消失，那些预定点不会再补跑（`nextRunAt` 已推进）。
- v1 只对当前工作区生效（会话列表本身是单 cwd）。`cwd` 字段已存，等跨 cwd 列表做完即可放开。
- 运行中的回合不跨进程重放：进程退出时记为 `aborted(exit)`。
- 不自动重试整次运行。LLM 调用失败内核自己会重试；再叠一层会放大成本和副作用。手动「重跑」即可。
- 时区跟随创建时选择，不跟随系统变化自动迁移。

---

## 10. 文件

新增：

```
src/contract/automations.ts             # Zod：Schedule/Automation/Run/请求/SSE 事件
src/server/schedule.ts                  # parseCron / nextRunAfter / describe（纯函数）
src/server/schedule.test.ts
src/server/automation-store.ts          # automations.json、runs.jsonl、state.md
src/server/automation-store.test.ts
src/server/automation-runner.ts         # 一次运行：建会话、拼 prompt、观察、超时、落记录
src/server/automation-runner.test.ts
src/server/scheduler.ts                 # 单定时器、并发槽、补跑、tick()
src/server/scheduler.test.ts
src/server/tools/automation.ts          # report 工具 + system prompt 注入（HostExtensionProvider）
src/web/components/AutomationsView.tsx  # 列表 + 详情
src/web/components/AutomationForm.tsx
src/web/components/AutomationRuns.tsx
src/web/lib/useAutomations.ts           # 拉取、变更、SSE 刷新
```

改动：

- `server/session-host.ts`：`createBackground(cwd)`；broker 的 unattended 参数；暴露 runner 需要的事件（订阅已够用）。
- `server/approvals.ts`：`unattended` + `allowedTools` + 立即拒绝原因。
- `server/tools/index.ts`：注册 `automation-run` provider。
- `server/main.ts`：7 条路由 + `automation_changed` 广播。
- `contract/api.ts`：`HostEvent` 增加一项。
- `web/components/Workspace.tsx`：`view: "thread" | "automations"` 切换。
- `web/components/Sidebar.tsx`：占位接上。
- `web/store.ts`：视图状态、角标计数。
- `web/App.tsx`：全局 SSE 处理新事件。

---

## 11. 分片

每一片都能独立用起来、独立验收。

| 片 | 内容 | 验收 |
|---|---|---|
| S1 | `schedule.ts` + 表驱动测试 | 第 1.3 节用例全绿，含 DST 与"永不触发" |
| S2 | 存储 + runner + `createBackground` + `report` 工具 + `POST /run` + `preview` | 调一次 `run`，得到一个可打开的会话，运行记录带结构化结论 |
| S3 | 调度器 + 补跑 + 并发槽 + 配额 + 自动暂停 + SSE | 假时钟驱动：到点触发、重叠 skip、错过补一次、连续失败暂停 |
| S4 | `AutomationsView` + 表单 + 运行历史 + 模板 +「设为自动化」 | 从空状态到"明早 9 点跑"不超过 3 次交互 |
| S5 | 通知（toast / 角标 / 桌面通知）+ 静默时段显式提示 | `attention` 通知一次且合并；`ok` 不打扰 |
| S6 | `state.md` 记忆注入 + 最近运行摘要 + fallback 质量指标 | 第二次运行能看到上次结论 |

---

## 12. 设计取舍一览

| 决定 | 为什么 |
|---|---|
| 自研 cron，不加依赖 | 时区/DST 行为必须可测、可解释；依赖换不来这层控制 |
| 墙钟时间推进 + 回验 | 休眠、改系统时间、DST 都不会让计划漂移 |
| 单定时器 + 幂等 `tick()` | 无忙循环，SSE 建连即可补跑 |
| 运行 = 会话 | 复用 transcript/成本/导出/分支，侧栏零改动 |
| 首条消息是普通用户消息 | 用户能编辑重发、分叉、手动救场 |
| 约定放 system prompt | 不占对话轮、压缩后仍生效 |
| `report` 工具而非解析文本 | 结构化结论可靠；fallback 比例成为质量指标 |
| 每次新会话 + `state.md` | 有连续性但上下文不膨胀 |
| 默认只读 + 立即拒绝 | 后台运行不能靠"5 分钟后超时拒绝"来表达权限 |
| 默认不通知、合并通知 | 主动性最贵的成本是用户的注意力 |
| 不自动重试整次运行 | 内核已重试 LLM；叠加会放大费用与副作用 |
| `nextRunAt` 落盘 | 错过要看得见，不能悄悄跳过 |
