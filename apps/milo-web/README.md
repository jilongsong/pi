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
| `MILO_WEB_CWD` | `process.cwd()` | 首次启动时写入默认工作空间；之后以工作空间设置里的默认值为准 |
| `MILO_WEB_WEB_ROOT` | 未设置 | 设置后由同一端口托管该目录的静态构建产物（桌面端用，见 `apps/milo-desktop`） |

## 工作空间

侧栏按目录分组列出所有工作空间。注册表在 `~/.milo/agent/milo-web/projects.json`，保存项目列表、默认目录和上次打开的会话；会话文件本身仍在内核的 `~/.milo/agent/sessions/<encoded-cwd>/`，不会因为添加或移除项目而移动。

- 新会话默认创建在「默认工作空间」；每个项目标题右侧的 `+` 直接在该项目新建，不改变默认值。
- 「新建任务」在未指定项目时使用默认工作空间。
- 首次启动（注册表不存在）用 `MILO_WEB_CWD` 播种；已有注册表时忽略该变量。
- 侧栏只读已注册项目的会话。磁盘上其他目录的会话不会丢：设置页的「未加入的目录」会列出它们，一次点击即可加入。
- 移除项目只把它从侧栏隐藏；目录和会话文件保留，再次添加同一路径就恢复。至少要保留一个工作空间。
- 打开会话会把它所属的项目标记为最近使用；重启后侧栏恢复上次打开的会话，而不是新建空会话。
- 路径比较在 Windows 上不区分大小写，`D:\work` 与 `D:/work` 是同一个项目。
- 会话标题就是第一条消息，但开头的目录路径会被剥掉并折叠空白：`F:\repo\app 分析下这个项目` 显示为「分析下这个项目」；只有路径时退回到目录名。时间列按日历日算，前一天显示「昨天」。

## 凭据与信任

模型与 key 来自 `~/.milo/agent`：`auth.json`，或 `models.json` 里各 provider 的配置。页面的模型下拉从 `/api/v1/sessions/:id/models` 读取，`available` 只表示配置了凭证，不代表密钥有效；调用失败会在 assistant 消息里显示原因。

项目级资源可能执行代码（`.milo/extensions`）或改写提示词（`.milo/settings.json`、技能、MCP 配置）。第一次打开一个目录时，页面会询问是否信任；未信任时只加载用户级资源。决定保存在 `~/.milo/agent/trust.json`，与 CLI 共用。

工具审批：只读工具（`read`、`grep`、`find`、`ls` 等）直接放行；`bash`、`write`、`edit`、MCP 工具等会先在页面上询问。可以允许一次、本会话、始终（写入 `~/.milo/agent/milo-approvals.json`），或拒绝；5 分钟无响应按拒绝处理。

输入条上的「需审批 / 完全访问」开关按工作区生效：开启后该目录下的所有工具调用不再询问，开启时会弹确认框说明影响，设置写入同一个文件的 `fullAccess` 列表，切换工作区各自独立。

## 工具注入与内置浏览器

内核的工具入口是 extension 的 `pi.registerTool()`。milo-web 把它收成一层
provider 组合（`src/server/tools/`），`session-host.ts` 不再直接列扩展：

- 内置 provider：codemode、tool_search、MCP、浏览器工具、浏览器上下文、审批、文件预览、任务契约。
- 新会话只声明 `tools/allowlist.ts` 里的内置名单；其余工具保持注册但不声明，
  由模型通过 `tool_search` 按需检索并加载。已有工具 loadout 的会话在运行时
  重建时保留原有工具，只合并名单，不会覆盖 tool_search 的结果。
- 宿主版 `tool_search` 搜索所有未激活的 `direct` / `codemode` / `deferred` 工具，
  排除 `hidden`、`model-only` 和 provider 无法声明的 schema；先用 BM25 排序，
  再用紧凑子串匹配补齐，加载结果从下一次模型调用开始声明，并按内核机制写入
  transcript（`/tree`、resume、fork 可恢复）。
- 页面不再提供工具开关；`GET /api/v1/sessions/:id/tools` 只用于诊断。
- 浏览器 provider 只在 `AGENT_BROWSER_BRIDGE` 与 `AGENT_BROWSER_TOKEN` 同时存在时
  返回扩展；普通 web 启动不会声明一组不可用的工具。
- 自定义工具：用户扩展放在 `~/.milo/agent/extensions/` 或可信工作区的
  `.milo/extensions/`，内核自动加载；不在名单里的工具（包括 `direct` 工具）
  也能被 tool_search 搜到。宿主也可以在创建 `SessionHost` 时追加 provider：

```ts
new SessionHost({
  extensionProviders: [
    createCustomToolsProvider("host-tools", tools),
    createMcpServersProvider("host-mcp", [{ name: "docs", config: { url: "https://..." } }]),
  ],
});
```

- MCP 仍由内置 MCP 扩展连接 `mcp.json`；`createMcpServersProvider` 只是给代码里
  注册服务器的宿主用，连接生命周期不变。MCP 工具默认 `codemode`，也能被
  tool_search 搜索并加载。若希望 MCP 工具只通过 tool_search 发现，可在
  `mcp.json` 顶层设置 `"autoEnableCodemode": false`，或给服务器设置
  `"exposure": "deferred"`；`autoEnableCodemode` 是内核官方字段，默认 `true`，
  项目级值覆盖用户级值。
- 侧栏「能力库」的 MCP 标签页直接编辑这两份 `mcp.json`：增删服务器、测试连接
  （真连一次、列出工具）、OAuth 登录、调暴露方式，保存后自动把改动应用到没有在
  运行的会话。详见 [docs/mcp.md](docs/mcp.md)。
- 「能力库」的技能标签页列出当前会话加载的技能（来源、描述、`/skill:<name>` 命令、
  文件路径）和加载器诊断，只读；改完 `SKILL.md` 点「重新读取」应用到空闲会话。
  详见 [docs/skills.md](docs/skills.md)。

内置浏览器只在桌面端出现（`WebContentsView`）。没有额外的 AI 授权开关：bridge
带一次性 token，浏览器工具只受工具审批控制。面板折叠只把原生视图收敛成 0 尺寸，
标签和 webContents 继续存活，读、点、输入、切标签仍然可用；需要看到页面时调用
`browser_open` 展开，截图仍要求面板可见。
浏览器工具的动作都作用于活动标签；`browser_switch_tab` 切换后其他工具跟随。
页面元信息（标签、标题、大小、标题数）随 prompt 的 `browserContext` 字段发送，
服务端用 `parseBrowserContextPayload` 校验后由 `before_agent_start` 追加到系统提示；
正文不会走这条通道，仍由 `browser_read` / `browser_snapshot` 读取。

## 图片与附件

输入条左侧的回形针、粘贴和拖入都能加图片。一条消息最多 10 张，单张 base64 上限 12M 字符，格式限 PNG / JPEG / WebP / GIF，也就是内核能原样交给提供方的那四种。当前模型不收图片时回形针置灰（是否收图来自 `/models` 每个模型的 `images`），但不会拦粘贴；要放开就在「系统设置 → 模型 → 编辑模型」里勾上「支持图片输入」，或者换个内置的多模态模型。

图片随 prompt 以 base64 发给内核。内核按模型的 `inputLimits.images.resize` 缩放、必要时转成 PNG，再写进会话 JSONL，所以会话文件会变大，而 resume、fork、导出都自带图片。

快照不带 base64：刚流过的回合在 SSE 事件里带字节（发送者立刻看到自己那张图），历史消息只带 `{ entryId, index }`，页面按 `/api/v1/sessions/:id/attachments/<entryId>/<index>` 取。这条路由从内核已落盘的会话条目读字节，不另存副本；消息被编辑改写后 ETag 会变。

编辑一条带图片的用户消息时，编辑器先把它的图读回来（历史消息要取一次字节），然后可以逐张删除或重新添加。保存按 `resend` 分成两条路：回退重发会把最终的文字加图片作为新 prompt，只改上下文则把同样的内容写成 context edit。重新生成也会带回那条用户消息原来的图片。

## 文件预览

模型写完文档后调用 `preview_file` 把它登记给页面：返回 `{ title, kind, mime, size?, file }`，记在工具结果的 `details.artifact` 里。transcript 就是存储——reload、fork、导出都自带登记，不需要第二个索引。

- 输入两种：`path` 是工作区里的文件（相对 cwd，也接受绝对路径，落在 cwd 外直接拒绝），`url` 只收 http(s)。`kind` 可覆盖按扩展名推断的渲染器。
- 快照给页面的是 `artifacts[]`（按注册它的 `toolCallId` 索引），实时新增走 `artifact` 事件。页面按 `kind` 选渲染器，不猜后缀。
- 图片（`kind: image`）平铺在消息正文里，点开在面板放大；其余一律是消息下的纸片卡（缩略图 + 文件名 + 类型·大小），点击在右侧功能区渲染。
- 渲染器：markdown 复用助手正文的组件；表格（csv/tsv）只读、冻结表头、数字右对齐；json/jsonl 先格式化再按代码渲染；代码带行号，长行可折行开关；pdf 交给浏览器内置查看器；html 放 sandbox iframe；docx/pptx 不内置渲染，给摘要和下载；其余二进制只给下载。
- 文件由 `GET /api/v1/sessions/:id/files?path=` 提供：限制在该会话 cwd 内（realpath 解析后重查，符号链接逃逸也会被拒），带 ETag 与 `no-cache`，`&download=1` 强制下载；超过 32 MB 拒绝。
- `preview_file` 只 stat 路径并在 transcript 里记一条登记，所以它在审批里算只读工具，不再弹确认。
- 右侧功能区没有文档时不是空白：它显示这一栏的用途（文档、图片、桌面端浏览器）和自己的关闭按钮。收起面板会保留已打开的文档，工具栏按钮出现一个圆点，再点同一个卡片即可回到原处。
- 岛屿右上角只有一个面板开关：普通 web 启动时开合功能区，桌面端由它开合内置浏览器。会话工具栏里不再有第二个浏览器按钮。

## 错误与重连

页面不显示 API 路径。请求失败先分类，再决定措辞和能不能重试：

- `502/503/504` 与网络断开显示「本地服务没有响应」，并说明恢复后会自动补回这段会话；启动时这两类失败会静默重试最多 6 次（后端重启通常只需要几秒），耗尽才把错误交到输入条上方。
- 页面持有会话 `id` 却拿到 `404` 时显示「这个会话已经不在了」，并自动打开最近的会话；其他 `404` 只说没找到。
- `401/403` 指向凭证问题；`409` 与 `400` 直接显示内核写的中文原因（例如「会话正在运行」）；其余 5xx 允许重试。
- 输入条上方是一个可关闭的提示卡：标题、可选的一行细节、按需出现的「重试」。重试会重开会话流并重拉快照；还没有会话时重跑首次加载。
- 会话流断线由 `EventSource` 自己重连，页面在 800ms 后才显示「正在重新连接」，避免快速重连闪一下；同时 2 秒后探一次快照，把「正在重连」和「会话已被删除」区分开。

## 结构

```text
src/
  contract/        # Zod：REST 形状 + SSE 事件，前后端共用
    api.ts
    artifacts.ts   # 预览文档：kind、文件来源、工具 details 的形状
    events.ts
    session-title.ts # 会话标题：剥离开头路径、折叠空白、回退与截断
    suggestions.ts # 空状态建议的响应形状
  server/
    main.ts        # Hono 路由 + 两条 SSE（会话流、全局会话列表流）
    session-host.ts # 每会话一个 runtime：快照、事件投影、生命周期、模型/工具/信任
    projects.ts     # 工作空间注册表：默认目录、上次会话、未注册目录扫描
    model-settings.ts # models.json 读写、模型合并视图、提供方模型拉取
    approvals.ts   # tool_call 钩子 → 页面审批 → block/allow 策略
    project.ts     # AgentSessionEvent → UiEvent（含消息 id 与 entryId）
    artifacts.ts   # 扩展名 → 渲染器、工作区路径约束、details → 页面 artifact
    suggestions.ts # 目录探测：脚本、锁文件、框架、README/AGENTS.md → 空状态建议
    tools/         # 内核扩展的组合层
      index.ts     # 内置 provider（codemode/tool_search/MCP/browser/审批）+ 自定义/MCP provider
      allowlist.ts # 新会话直接声明的内置工具名单与合并规则
      tool-search.ts # 宿主版 tool_search：搜索未加载工具并加入 active 集
      browser.ts   # browser_* 工具：schema、结果整形、错误翻译、按需曝光
      browser-context.ts # 每会话的浏览器元信息 + before_agent_start 注入
      preview.ts   # preview_file：把文件登记给页面预览
      types.ts     # HostExtensionProvider 契约
  web/
    App.tsx        # 数据接线：会话列表、当前会话 SSE、全局 SSE
    store.ts       # zustand：消息、工具状态、队列、重试、压缩、审批、用量
    browser-env.d.ts # desktop preload 暴露的 window.agentBrowser 类型
    lib/artifacts.ts   # 预览文档：取字节的 URL、类型标签与徽标
    lib/failure.ts     # 请求/流错误 → 可读标题、细节与是否可重试
    lib/highlight.ts   # highlight.js core + 按需语言，输出 token 数据而非 HTML
    lib/thread-window.ts # 长会话挂载窗口：最近 N 个回合 + 每页展开数
    lib/attachments.ts # 图片附件：读文件、读回历史消息的图片、拼 prompt 载荷
    lib/browser-context.ts # 随 prompt 发送的标签元信息（面板打开时）
    components/
      Workspace.tsx       # 页面骨架：左侧会话栏 + 白色内容岛（岛内是对话列 + 通高功能区）
      Sidebar.tsx         # 会话栏：新建任务、自动化、能力库、按项目分组的会话、搜索、系统设置（可收起）
      SessionBar.tsx      # 工具栏：新建会话、侧栏开关、标题与操作、浏览器开关、功能区开关
      SidePanel.tsx       # 右侧功能区：通高空白面板，左缘拖拽调宽（双击复位），可收起；浏览器打开时让位
      ProjectGroup.tsx    # 侧栏的一个项目分组：折叠、计数、运行标记、组内新建
      ProjectMenu.tsx     # 项目操作：重命名、置顶、设默认、移除
      AddProjectDialog.tsx # 添加工作空间：路径、名称、设为默认、最近目录建议
      WorkspaceSettings.tsx # 设置页的工作空间：默认目录、项目列表、未加入目录
      Thread.tsx          # 按回合分组消息、贴底跟随、回到最新、每条消息的会话分支入口
      UserBubble.tsx      # 用户消息 + 编辑重发 / 复制 / 查看分支 / 分叉 / 从上下文排除
      AssistantTurn.tsx   # Markdown、思考（流式时微光）、流式光标、工具组、错误、重生成 / 分支 / 复制
      ToolRun.tsx         # 工具日志：一步一行、实时输出、diff
      Composer.tsx        # 输入条 + 底部功能区（附件/模型/上下文/排队/停止/发送）、审批卡、队列与重试
      Attachments.tsx     # 附件缩略图与回形针按钮，输入条和消息编辑器共用
      ArtifactCards.tsx   # 消息下的预览卡片；图片平铺，其余开面板
      CodeBlock.tsx       # 代码块：语言标签、复制、高亮 token
      ArtifactPreview.tsx # 右侧面板：按 kind 渲染 md/表格/代码/json/pdf/网页
      ContextMeter.tsx    # 功能区里的上下文用量：当前值、累计用量、估算口径
      AccessControl.tsx   # 功能区的审批模式：需审批 / 完全访问（按工作区持久化）
      ModelPicker.tsx     # 模型下拉、上下文上限、思考等级
      LibraryView.tsx     # 能力库：标签页容器（MCP 服务器、技能）
      McpSettings.tsx     # MCP 页：服务器列表、连接测试、登录、行内编辑器
      SkillsView.tsx      # 技能页：当前会话加载的技能、详情、诊断、重新读取
      SettingsDialog.tsx  # 系统设置弹窗：主题/模型/工作空间页面外壳
      ModelSettings.tsx   # 模型管理器：provider 设置、模型限制、拉取与导入
      TreeDialog.tsx      # 会话分支树：切换分支、可选的离开分支摘要
      TrustBanner.tsx     # 项目信任提示
      SessionMenu.tsx     # 会话行操作：重命名、导出、删除
      Bot.tsx             # 角色：戴耳机是品牌标记，不戴耳机用于对话状态（待命 / 思考）
    mock/
      fixture.ts          # 固定会话，用来离线看布局
      main.tsx
```

无后端预览：`npm run dev:web` 后打开 <http://localhost:5173/mock.html>，`#dark` 看暗色，`#empty` 看空状态，`#stream` 回放一段流式回答（验证渲染与滚动），`#live` 停在一句未写完的回答上（看流式光标），`#thinking` 停在思考中（看思考动效与展开），`#running` 停在一次工具调用里（看运行中的行与实时输出），`#running#cycle` 每 1.8 秒切换一次当前步骤（看命令滚动），`#preview` 打开一张预览卡片用来看面板渲染（markdown、csv、代码是这一页自己提供的固定文件）。

## 接口

会话相关路由都带 `:id`，因此多个标签页可以各看一个会话，互不切换服务端的“当前会话”。`/api/v1/session/*` 是无 `:id` 的兼容别名，作用于最近打开的会话。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/v1/sessions` | `{ sessions[], currentId }`：所有已注册项目的会话，按更新时间倒序；每行带 `projectPath`；运行中的会话即使尚未落盘也在列表里 |
| POST | `/api/v1/sessions` | `{ projectPath? }`：在指定项目（省略则默认工作空间）新建会话，返回快照 |
| GET | `/api/v1/projects` | `{ projects[], unregistered[], defaultPath }`：注册表、默认目录，以及磁盘上未加入的目录 |
| POST | `/api/v1/projects` | `{ path, name?, makeDefault? }`：添加目录，返回整个注册表 |
| PATCH | `/api/v1/projects` | `{ path, name?, pinned?, makeDefault? }`：重命名、置顶、设为默认 |
| DELETE | `/api/v1/projects` | `{ path }`：只从侧栏移除，保留会话文件；最后一个工作空间不可移除 |
| GET | `/api/v1/workspace` | `{ cwd, defaultPath }`：兼容旧客户端的默认目录查询 |
| GET | `/api/v1/sessions/:id` | 完整快照（消息、工具、队列、重试、压缩、审批、用量、信任状态） |
| POST | `/api/v1/sessions/:id/open` | 确保该会话的 runtime 已加载；不会中止其他会话的运行 |
| DELETE | `/api/v1/sessions/:id` | 中止并销毁 runtime，把会话文件移到回收站（没有 `trash` 时移到 `.trash/`） |
| PATCH | `/api/v1/sessions/:id` | `{ name }` 重命名 |
| POST | `/api/v1/sessions/:id/fork` | `{ entryId, position: "before"\|"at" }` 从消息分叉出新会话 |
| GET | `/api/v1/sessions/:id/tree` | 扁平化的会话树（含活动分支、叶子、标签、子节点数） |
| POST | `/api/v1/sessions/:id/navigate` | `{ entryId, summarize? }` 切换当前分支（要求空闲） |
| POST | `/api/v1/sessions/:id/prompt` | `{ text, images?: PromptImage[], streamingBehavior?: "steer"\|"followUp", browserContext? }`，返回 202，回答走 SSE；`text` 可以只带图片时为空；`browserContext` 是标签元信息，正文不经过它 |
| GET | `/api/v1/sessions/:id/attachments/:entryId/:index` | 会话里某条消息的图片字节（`entryId` + 内容下标），带 ETag，不以 base64 进快照 |
| GET | `/api/v1/sessions/:id/files?path=` | 预览面板读工作区文件；限制在会话 cwd 内，带 ETag，`&download=1` 强制下载 |
| POST | `/api/v1/sessions/:id/abort` | 停止当前运行 |
| POST | `/api/v1/sessions/:id/messages/:entryId/edit` | `{ content, images?, resend? }`：`images` 是编辑后的附件集合；`resend` 只回退到该消息之前，由页面随后发 prompt；`false` 只改写模型上下文 |
| POST | `/api/v1/sessions/:id/messages/:entryId/regenerate` | 回退到该回答对应的用户消息，返回 `{ snapshot, prompt, images? }`；页面随后发 prompt |
| POST | `/api/v1/sessions/:id/messages/:entryId/omit` | 从模型上下文排除该消息，不删分支 |
| POST | `/api/v1/sessions/:id/compact` | `{ instructions? }` 手动压缩上下文 |
| POST | `/api/v1/sessions/:id/queue/clear` | 清空插话/排队消息 |
| POST | `/api/v1/sessions/:id/approvals/:approvalId` | `{ decision: "once"\|"session"\|"always"\|"deny" }` |
| GET | `/api/v1/sessions/:id/tools` | 只读诊断：列出工具与当前 active 状态 |
| GET | `/api/v1/sessions/:id/suggestions` | 空状态的建议：读该会话目录的 package.json、锁文件、`.git`、README、AGENTS.md 等，返回最多 4 条建议与 4 个徽标 |
| POST | `/api/v1/sessions/:id/trust` | `{ trusted }`：写入信任决定并重新加载资源 |
| POST | `/api/v1/sessions/:id/full-access` | `{ enabled }`：按工作区开启/关闭完全访问（跳过所有工具审批），返回快照 |
| GET | `/api/v1/sessions/:id/models` | `{ current, models[], providers[] }`；每个模型带 `images`，表示能否收图片 |
| POST | `/api/v1/sessions/:id/model` | `{ provider, id, persist? }` |
| POST | `/api/v1/sessions/:id/thinking` | `{ level, persist? }` |
| POST | `/api/v1/sessions/:id/providers/:providerId/api-key` | `{ apiKey }`：走 provider 的 api-key 登录流程，写入 `auth.json` 并返回刷新后的模型列表 |
| GET | `/api/v1/model-settings` | 合并 `models.json` 与有效模型目录：provider、来源、上下文/输出上限 |
| POST | `/api/v1/model-settings/providers` | `{ id, name?, api, baseUrl }`：新建自定义供应商写入 `models.json`；ID 不与内置或已有供应商冲突 |
| PATCH | `/api/v1/model-settings/providers/:providerId` | `{ name?, baseUrl?, api? }`：覆盖提供方设置 |
| DELETE | `/api/v1/model-settings/providers/:providerId` | 删除 `models.json` 里的供应商条目；内置供应商只清除覆盖，会话正在使用其模型时拒绝 |
| PUT | `/api/v1/model-settings/providers/:providerId/models/:modelId` | `{ name?, contextWindow?, maxTokens?, reasoning? }`：新增/编辑模型；内置模型写入 `modelOverrides` |
| DELETE | `/api/v1/model-settings/providers/:providerId/models/:modelId` | 删除自定义模型或清除内置模型覆盖；当前会话正在使用的模型不可删 |
| POST | `/api/v1/model-settings/providers/:providerId/fetch-models` | 用已解析的凭证请求提供方 `/models`，返回远程模型列表 |
| POST | `/api/v1/model-settings/providers/:providerId/import-models` | `{ models[] }`：把远程模型写入 `models.json`，跳过已存在项 |
| GET | `/api/v1/sessions/:id/export?format=html\|jsonl` | 下载完整会话；导出在临时目录生成，不污染工作区 |
| GET | `/api/v1/sessions/:id/events` | 会话 SSE：`snapshot`，然后 `ui` 事件（`{ sessionId, seq, event }`），15 秒 `ping` |
| GET | `/api/v1/events` | 全局 SSE：`{ kind: "sessions_changed"\|"session_status"\|"session_deleted" }` |

`ui` 事件的 `kind`：`message`、`delta`、`message_end`、`tool_start`、`tool_update`、`tool_end`、`artifact`、`status`、`queue`、`retry`、`compaction`、`model`、`thinking`、`session`、`usage`、`approval`、`approval_resolved`、`reset`、`error`。

快照是权威状态，`seq` 是单调序号。页面把 `snapshot.seq` 与已应用事件比较，较旧的快照不会覆盖较新的实时事件；`reset` 只触发重拉，不直接改消息。

## 会话与模型

- 会话来自内核的 `SessionManager`：JSONL 文件在 `~/.milo/agent/sessions/<encoded-cwd>/`，重启后可从侧栏恢复。空会话（还没有消息）不会落盘，切换走后即消失，这是内核行为。
- 每个打开的会话有自己的 `AgentSessionRuntime`。新建或打开另一个会话不会中止旧会话的运行；服务端只把空闲、无订阅者的会话在 30 分钟后回收。
- 历史消息由 `buildSessionProjection()` 重新投影，`entryId` 指向会话文件里的条目；流式消息使用 `m<n>` id，`message_end` 到达时补上 `entryId`。编辑、重新生成、分叉都依赖它。
- 工具调用状态（运行/成功/失败、实时输出、diff）由 `tool_execution_*` 事件维护；bash 的 partial update 是完整快照，服务端按 `replace` 处理，`bash_execution_update` 才是追加。
- 模型配置有两个入口：输入条的模型 chip 用于快速切换模型与思考等级；左下角“系统设置 → 模型”是完整的管理器。
- 模型管理器支持：新建供应商（ID、API 协议、Base URL，写入 models.json）；删除或重置 models.json 里的供应商；覆盖 provider 的显示名称/Base URL/API 协议；保存或更换 API Key；按 provider 搜索模型；新增/编辑/删除模型；修改 `contextWindow`、`maxTokens`、`reasoning`、`images`；从提供方 `/models` 拉取模型并选择导入。
- `images` 就是内核的 input 模态：勾上写成 `input: ["text","image"]`，取消写回 `["text"]`；自定义模型写进 models.json 的 `models[]`，内置模型写进 `modelOverrides`。自定义供应商的模型默认只有 `["text"]`，所以自建的视觉模型要在这里勾一次，输入条的回形针才会亮。
- 页面只展示白名单内的内置提供方（当前为 deepseek、anthropic）和 models.json 里定义的自定义供应商；自定义供应商数量不限。
- 对内置模型修改限制时写入 `models.json` 的 `modelOverrides`，不修改内核生成的模型目录；自定义模型直接写入 provider 的 `models` 数组。写入后刷新 `ModelRuntime`，失败会恢复原文件。
- API Key 通过 provider 自己的 api-key 登录流程写入 `~/.milo/agent/auth.json`；OAuth 登录仍只支持 CLI。

## 消息渲染

- 助手正文走 Markdown（GFM）：标题、列表、表格、引用、代码块、链接。字号固定 14/22，标题最大 17px，层级靠字重与间距而不是大号字。
- 用户消息与思考保持纯文本：用户输入不被当作 Markdown 解释，思考里的片段也不会被重新排版。用户消息里的图片渲染成缩略图，点击在新窗口打开原图。
- 安全：模型输出中的 raw HTML 全部丢弃；链接只允许 http(s)/mailto/页内，外链新窗口打开；图片只允许 https 与 `data:image`。
- 工具调用是“一步一行”的日志：中文动词（读取/运行/修改/搜索/查找/列出/调用）、目标、耗时；未知工具与 `mcp__*` 降级为原名加参数摘要。
- 有输出的步骤可展开，失败行与短 diff 默认展开；输出块可滚动、可复制。
- diff 来自工具 details 的 `patch`：实时事件与历史会话两条路径都带（历史从 toolResult entry 的 details 重放），超过 400 行截断。
- 代码块用 highlight.js 的 core 加 13 种按需语言（ts/js/json/bash/css/html/markdown/yaml/python/go/rust/sql/diff）着色，带语言标签与复制按钮。token 以数据形式渲染，模型给的文本永远不会变成 HTML；未知语言或超过 40k 字符的块回退为纯文本。
- 工具结果里的图片（截图、图表）在展开后显示为缩略图，点击在新窗口打开原图。实时回合内联字节，重载后的快照只带 `{ entryId, index }`，按同一条 attachments 路由取。
- 超长会话默认只挂载最近 40 个回合，顶部按 40 个一页展开更早内容；展开时保持与底部的距离，视口里的内容不会跳。

## 已知限制

- 单 cwd、单用户、无鉴权，只监听 loopback；全局会话列表仍只包含当前工作目录。
- 页面不提供斜杠命令和 OAuth 登录；API Key 已可在系统设置中配置，OAuth 仍使用 CLI。
- 浏览器面板只在桌面端可用；纯 web 启动不会注册 `browser_*` 工具，tool_search 也搜不到它们。
- 代码块没有语法高亮；工具结果里的截图仍投影为「[图片]」占位，没有缩略图（用户消息的图片有）。
- 运行中的回合只存在于服务端内存：进程退出后，已落盘的消息还在，但当前回答不会继续；刷新页面会从快照恢复已完成的部分。
- 自动重试/压缩状态是事件驱动的：页面在重试或压缩进行中才连上时，快照可能显示为空，直到下一个事件。

## 下一步

1. 斜杠命令：把扩展命令接到页面输入条。
2. 模型登录：OAuth 的最小流程（API Key 已支持）。
3. 附件里除图片之外的文件（PDF、表格）：内核只收图片，文本类可以先读成文本再送。
4. 长会话的虚拟滚动：现在按回合分批挂载，滚动仍然交给浏览器布局。
5. 跨 cwd 的会话列表（`SessionManager.listAll`）与搜索。
