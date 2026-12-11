# milo-web

Milo 的 Web 客户端：Vite + React 前端，Hono + `pi-coding-agent` 后端。

后端为**每个会话保留一个 `AgentSessionRuntime`**。打开另一个会话不会中止正在运行的回合；页面刷新或断线重连时，服务端先发一份完整快照，再用带序号的 SSE 事件补齐。

## 启动

要求 Node ≥ 22.19（内核的 `engines` 下限）。

依赖由仓库根的 npm workspaces 管理。首次启动前在仓库根执行一次 `npm install`，不要在 `apps/milo-web` 里用 `pnpm install`：pnpm 会从 registry 拉 `@earendil-works/*` 的发布版，其中的 `pi-codemode` 缺少本地版本才有的 `./discovery` 导出，后端启动时报 `ERR_PACKAGE_PATH_NOT_EXPORTED`。

一条命令同时起后端和前端（`scripts/dev.mjs` 拉起两个子进程，任一退出就一起停）：

```sh
cd apps/milo-web
npm run dev
```

打开 <http://localhost:5173>。Vite 把 `/api` 代理到 8787。需要单独调试某一端时，仍可分别运行 `npm run dev:server`（8787）或 `npm run dev:web`（5173）。

Vite 8 有项目级启动锁。若看到 `Found another Vite dev process for this project`，说明上一个 dev server 还活着；先结束它（`netstat -ano | findstr :5173` 找到 PID）再启动。

环境变量：

| 变量 | 默认 | 说明 |
|---|---|---|
| `MILO_WEB_PORT` | `8787` | 后端端口 |
| `MILO_WEB_CWD` | `process.cwd()` | agent 的工作目录，工具的相对路径基准 |
| `MILO_WEB_WEB_ROOT` | 未设置 | 设置后由同一端口托管该目录的静态构建产物（桌面端用，见 `apps/milo-desktop`） |

## 凭据与信任

模型与 key 来自 `~/.milo/agent`：`auth.json`，或 `models.json` 里各 provider 的配置。页面的模型下拉从 `/api/v1/sessions/:id/models` 读取，`available` 只表示配置了凭证，不代表密钥有效；调用失败会在 assistant 消息里显示原因。

项目级资源可能执行代码（`.milo/extensions`）或改写提示词（`.milo/settings.json`、技能、MCP 配置）。第一次打开一个目录时，页面会询问是否信任；未信任时只加载用户级资源。决定保存在 `~/.milo/agent/trust.json`，与 CLI 共用。

工具审批：只读工具（`read`、`grep`、`find`、`ls` 等）直接放行；`bash`、`write`、`edit`、MCP 工具等会先在页面上询问。可以允许一次、本会话、始终（写入 `~/.milo/agent/milo-approvals.json`），或拒绝；5 分钟无响应按拒绝处理。

## 结构

```text
src/
  contract/        # Zod：REST 形状 + SSE 事件，前后端共用
    api.ts
    events.ts
  server/
    main.ts        # Hono 路由 + 两条 SSE（会话流、全局会话列表流）
    session-host.ts # 每会话一个 runtime：快照、事件投影、生命周期、模型/工具/信任
    model-settings.ts # models.json 读写、模型合并视图、提供方模型拉取
    approvals.ts   # tool_call 钩子 → 页面审批 → block/allow 策略
    project.ts     # AgentSessionEvent → UiEvent（含消息 id 与 entryId）
  web/
    App.tsx        # 数据接线：会话列表、当前会话 SSE、全局 SSE
    store.ts       # zustand：消息、工具状态、队列、重试、压缩、审批、用量
    components/
      Workspace.tsx       # 页面骨架：左侧导航 + 白色内容岛 + 右侧工作台
      Sidebar.tsx         # 导航：新建任务、能力库、自动化任务、系统设置（可折叠）
      SessionBar.tsx      # 会话标题行：重命名/删除/导出、新建会话
      WorkbenchPanel.tsx  # 右侧宽面板：会话历史 / 产物 / 任务
      Thread.tsx          # 按回合分组消息、回到最新、每条消息的会话分支入口
      UserBubble.tsx      # 用户气泡 + 编辑重发 / 复制 / 查看分支 / 分叉 / 从上下文排除
      AssistantTurn.tsx   # Markdown、思考、工具组、错误、重新生成 / 查看分支 / 分叉 / 复制
      ToolRun.tsx         # 工具日志：一步一行、实时输出、diff
      Composer.tsx        # 输入条 + 底部功能区（模型/上下文/排队/停止/发送）、审批卡、队列与重试
      ContextMeter.tsx    # 功能区里的上下文用量：当前值、累计用量、估算口径
      ModelPicker.tsx     # 模型下拉、上下文上限、思考等级
      SettingsDialog.tsx  # 系统设置弹窗：主题与模型页面外壳
      ModelSettings.tsx   # 模型管理器：provider 设置、模型限制、拉取与导入
      TreeDialog.tsx      # 会话分支树：切换分支、可选的离开分支摘要
      TrustBanner.tsx     # 项目信任提示
      SessionMenu.tsx     # 会话行操作：重命名、导出、删除
    mock/
      fixture.ts          # 固定会话，用来离线看布局
      main.tsx
```

无后端预览：`npm run dev:web` 后打开 <http://localhost:5173/mock.html>，`#dark` 看暗色，`#empty` 看空状态，`#stream` 回放一段流式回答（验证渲染与滚动）。

## 接口

会话相关路由都带 `:id`，因此多个标签页可以各看一个会话，互不切换服务端的“当前会话”。`/api/v1/session/*` 是无 `:id` 的兼容别名，作用于最近打开的会话。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/v1/sessions` | `{ sessions[], currentId }`：当前 cwd 的历史会话，按更新时间倒序；运行中的会话即使尚未落盘也在列表里 |
| POST | `/api/v1/sessions` | 新建会话，返回快照 |
| GET | `/api/v1/sessions/:id` | 完整快照（消息、工具、队列、重试、压缩、审批、用量、信任状态） |
| POST | `/api/v1/sessions/:id/open` | 确保该会话的 runtime 已加载；不会中止其他会话的运行 |
| DELETE | `/api/v1/sessions/:id` | 中止并销毁 runtime，把会话文件移到回收站（没有 `trash` 时移到 `.trash/`） |
| PATCH | `/api/v1/sessions/:id` | `{ name }` 重命名 |
| POST | `/api/v1/sessions/:id/fork` | `{ entryId, position: "before"\|"at" }` 从消息分叉出新会话 |
| GET | `/api/v1/sessions/:id/tree` | 扁平化的会话树（含活动分支、叶子、标签、子节点数） |
| POST | `/api/v1/sessions/:id/navigate` | `{ entryId, summarize? }` 切换当前分支（要求空闲） |
| POST | `/api/v1/sessions/:id/prompt` | `{ text, streamingBehavior?: "steer"\|"followUp" }`，返回 202，回答走 SSE |
| POST | `/api/v1/sessions/:id/abort` | 停止当前运行 |
| POST | `/api/v1/sessions/:id/messages/:entryId/edit` | `{ content, resend? }`：`resend` 只回退到该消息之前，由页面随后发 prompt；`false` 只改写模型上下文 |
| POST | `/api/v1/sessions/:id/messages/:entryId/regenerate` | 回退到该回答对应的用户消息，返回 `{ snapshot, prompt }`；页面随后发 prompt |
| POST | `/api/v1/sessions/:id/messages/:entryId/omit` | 从模型上下文排除该消息，不删分支 |
| POST | `/api/v1/sessions/:id/compact` | `{ instructions? }` 手动压缩上下文 |
| POST | `/api/v1/sessions/:id/queue/clear` | 清空插话/排队消息 |
| POST | `/api/v1/sessions/:id/approvals/:approvalId` | `{ decision: "once"\|"session"\|"always"\|"deny" }` |
| GET/POST | `/api/v1/sessions/:id/tools` | 列出/设置活动工具 |
| POST | `/api/v1/sessions/:id/trust` | `{ trusted }`：写入信任决定并重新加载资源 |
| GET | `/api/v1/sessions/:id/models` | `{ current, models[], providers[] }` |
| POST | `/api/v1/sessions/:id/model` | `{ provider, id, persist? }` |
| POST | `/api/v1/sessions/:id/thinking` | `{ level, persist? }` |
| POST | `/api/v1/sessions/:id/providers/:providerId/api-key` | `{ apiKey }`：走 provider 的 api-key 登录流程，写入 `auth.json` 并返回刷新后的模型列表 |
| GET | `/api/v1/model-settings` | 合并 `models.json` 与有效模型目录：provider、来源、上下文/输出上限 |
| PATCH | `/api/v1/model-settings/providers/:providerId` | `{ name?, baseUrl?, api? }`：覆盖提供方设置 |
| PUT | `/api/v1/model-settings/providers/:providerId/models/:modelId` | `{ name?, contextWindow?, maxTokens?, reasoning? }`：新增/编辑模型；内置模型写入 `modelOverrides` |
| DELETE | `/api/v1/model-settings/providers/:providerId/models/:modelId` | 删除自定义模型或清除内置模型覆盖；当前会话正在使用的模型不可删 |
| POST | `/api/v1/model-settings/providers/:providerId/fetch-models` | 用已解析的凭证请求提供方 `/models`，返回远程模型列表 |
| POST | `/api/v1/model-settings/providers/:providerId/import-models` | `{ models[] }`：把远程模型写入 `models.json`，跳过已存在项 |
| GET | `/api/v1/sessions/:id/export?format=html\|jsonl` | 下载完整会话；导出在临时目录生成，不污染工作区 |
| GET | `/api/v1/sessions/:id/events` | 会话 SSE：`snapshot`，然后 `ui` 事件（`{ sessionId, seq, event }`），15 秒 `ping` |
| GET | `/api/v1/events` | 全局 SSE：`{ kind: "sessions_changed"\|"session_status"\|"session_deleted" }` |

`ui` 事件的 `kind`：`message`、`delta`、`message_end`、`tool_start`、`tool_update`、`tool_end`、`status`、`queue`、`retry`、`compaction`、`model`、`thinking`、`session`、`usage`、`approval`、`approval_resolved`、`reset`、`error`。

快照是权威状态，`seq` 是单调序号。页面把 `snapshot.seq` 与已应用事件比较，较旧的快照不会覆盖较新的实时事件；`reset` 只触发重拉，不直接改消息。

## 会话与模型

- 会话来自内核的 `SessionManager`：JSONL 文件在 `~/.milo/agent/sessions/<encoded-cwd>/`，重启后可从侧栏恢复。空会话（还没有消息）不会落盘，切换走后即消失，这是内核行为。
- 每个打开的会话有自己的 `AgentSessionRuntime`。新建或打开另一个会话不会中止旧会话的运行；服务端只把空闲、无订阅者的会话在 30 分钟后回收。
- 历史消息由 `buildSessionProjection()` 重新投影，`entryId` 指向会话文件里的条目；流式消息使用 `m<n>` id，`message_end` 到达时补上 `entryId`。编辑、重新生成、分叉都依赖它。
- 工具调用状态（运行/成功/失败、实时输出、diff）由 `tool_execution_*` 事件维护；bash 的 partial update 是完整快照，服务端按 `replace` 处理，`bash_execution_update` 才是追加。
- 模型配置有两个入口：输入条的模型 chip 用于快速切换模型与思考等级；左下角“系统设置 → 模型”是完整的管理器。
- 模型管理器支持：覆盖 provider 的显示名称/Base URL/API 协议；保存或更换 API Key；按 provider 搜索模型；新增/编辑/删除模型；修改 `contextWindow`、`maxTokens`、`reasoning`；从提供方 `/models` 拉取模型并选择导入。
- 对内置模型修改限制时写入 `models.json` 的 `modelOverrides`，不修改内核生成的模型目录；自定义模型直接写入 provider 的 `models` 数组。写入后刷新 `ModelRuntime`，失败会恢复原文件。
- API Key 通过 provider 自己的 api-key 登录流程写入 `~/.milo/agent/auth.json`；OAuth 登录仍只支持 CLI。

## 消息渲染

- 助手正文走 Markdown（GFM）：标题、列表、表格、引用、代码块、链接。字号固定 14/22，标题最大 17px，层级靠字重与间距而不是大号字。
- 用户消息与思考保持纯文本：用户输入不被当作 Markdown 解释，思考里的片段也不会被重新排版。
- 安全：模型输出中的 raw HTML 全部丢弃；链接只允许 http(s)/mailto/页内，外链新窗口打开；图片只允许 https 与 `data:image`。
- 工具调用是“一步一行”的日志：中文动词（读取/运行/修改/搜索/查找/列出/调用）、目标、耗时；未知工具与 `mcp__*` 降级为原名加参数摘要。
- 有输出的步骤可展开，失败行与短 diff 默认展开；输出块可滚动、可复制。
- diff 来自工具 details 的 `patch`：实时事件与历史会话两条路径都带（历史从 toolResult entry 的 details 重放），超过 400 行截断。
- 超过 30k 字符的正文退化为纯文本，避免流式重排卡顿。

## 已知限制

- 单 cwd、单用户、无鉴权，只监听 loopback；全局会话列表仍只包含当前工作目录。
- 页面不提供图片粘贴/附件、斜杠命令、OAuth 登录和工具开关界面；API Key 已可在系统设置中配置，OAuth 仍使用 CLI。
- 代码块没有语法高亮；图片消息仍投影为「[图片]」占位。
- 运行中的回合只存在于服务端内存：进程退出后，已落盘的消息还在，但当前回答不会继续；刷新页面会从快照恢复已完成的部分。
- 自动重试/压缩状态是事件驱动的：页面在重试或压缩进行中才连上时，快照可能显示为空，直到下一个事件。

## 下一步

1. 图片/附件：粘贴、缩略图、随 prompt 送入内核。
2. 工具开关与斜杠命令：把 `getAllTools()` / 扩展命令接到页面。
3. 模型登录：OAuth 的最小流程（API Key 已支持）。
4. 语法高亮与大体量会话的虚拟滚动。
5. 跨 cwd 的会话列表（`SessionManager.listAll`）与搜索。
