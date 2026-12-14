# MCP 服务器

milo-web 在侧栏的「能力库」（MCP 服务器 标签页）里管理 MCP 服务器：本地进程（stdio）和 HTTP 两种传输，可以测试连接、登录、决定工具的暴露方式。这一页只编辑文件，加载仍然是内核自己的事——所以页面上看到的就是会话会加载的。

## 位置

侧栏「能力库」→「MCP 服务器」。它不是系统设置弹窗里的一页：配置要能看清完整命令、要看项目级覆盖、要和当前工作区对照，弹窗的宽度和层级都不合适；能力库以后还会并列放技能、扩展这些同类来源。

## 文件

| 文件 | 作用 |
|---|---|
| `~/.milo/agent/mcp.json` | 全局服务器，所有项目可见 |
| `<项目>/.milo/mcp.json` | 项目服务器，只在项目被信任时加载 |
| `~/.milo/agent/mcp-auth.json` | OAuth 凭据，由登录流程写入 |
| `~/.milo/agent/mcp.log` | 服务器日志（`notifications/message`） |

两处都是 MCP 客户端共用的 `mcpServers` 结构，可以直接从别的客户端复制过来。项目条目可以**覆盖**同名全局条目的 `enabled`、`exposure`、`toolExposure`（`{ "sentry": { "exposed": … } }` 这种只写这三个字段的条目），也可以整份新增服务器；项目文件不能带 `auth`，这样仓库没法决定凭据去哪里。

## 生效时机

会话在 `session_start` 时读配置。改完文件后：

- 保存时页面自动调用 `POST /api/v1/sessions/reload`，把改动应用到**没有在运行**的会话（`session.reload()`，等价于内核的 `/reload`）。
- 正在流式输出的会话不动它：输出是用户的，不该为一次设置变更被打断；提示会说明有几个会话要等下一次运行。

## 工具怎么暴露给模型

| 暴露 | 行为 |
|---|---|
| `codemode`（默认） | 工具不声明给模型，由 `codemode` 脚本用 `api()` 调用；只占一行命名空间 |
| `deferred` | 先不声明，模型用 `tool_search` 加载后直接调用 |
| `direct` | 像内建工具一样声明；工具多时吃上下文，首个 prompt 最多等 10 秒连接 |
| `hidden` | 注册但不可调用 |

`readOnly` 权限档的后台自动化会被直接拒绝 MCP 工具（服务器能写，不是"只读"），`workspace` 档允许。

## 工具列表

行尾的按钮是工具数量，点开列出这个服务器在**当前会话**里注册的每个工具：名字（去掉 `mcp__<服务器>__` 前缀）加它自己的描述，描述超过三行截断，列表过高时内部滚动。它读的是会话已经注册的工具，不是现场连接 —— 打开页面不会去 spawn 进程，看到的也就是模型此刻能读到的工具说明。

刚保存一个服务器时会话正在重载，工具会在连上之后出现（页面会自己重读几次）；停用的显示"已停用"，启用但还没连上的显示"未连接"。

## 测试连接

`POST /api/v1/mcp/servers/:name/test` 用服务器的真实传输连一次、列出工具、断开，不建会话、不动 transcript。它和会话走同一份凭据，所以"已登录但只在设置里失败"这种不一致不会出现。

## 登录（OAuth）

HTTP 且没有 `Authorization` 头（也没有 `auth.provider`）的服务器用 OAuth：

1. `POST /api/v1/mcp/servers/:name/login` 启动内核的登录流程，返回一个 `loginId`。
2. 服务器在本机开一个 loopback 回调，页面轮询 `GET /api/v1/mcp/logins/:id`，拿到 `authorizationUrl` 后打开它。
3. 浏览器授权后回调落到本机，凭据写进 `mcp-auth.json`；下一次运行带上它。
4. 浏览器打不开本机回调时（远程桌面、SSH），把地址栏里的完整 URL 粘回页面，`POST /api/v1/mcp/logins/:id/redirect`。

## 扩展的提示会显示出来

`ctx.ui.notify` 以前在 milo-web 里是空实现——服务器连不上、需要重新登录这些消息全部丢掉。现在每个会话都绑定一个 UI context（`createHeadlessUIContext`），`notify` 变成页面输入框上方的一条提示（自动消失，可手动关闭）。其余对话框仍然是 no-op：网页端没有模态输入。

## 接口

```
GET    /api/v1/mcp                            { servers, errors, globalPath, project }
POST   /api/v1/mcp/servers                     新增（scope: global | project）
PATCH  /api/v1/mcp/servers/:name               改字段、enabled、exposure
DELETE /api/v1/mcp/servers/:name               删（连带删项目覆盖）
POST   /api/v1/mcp/servers/:name/test          连接测试
POST   /api/v1/mcp/servers/:name/login         开始登录
GET    /api/v1/mcp/logins/:id                  登录状态（含授权 URL）
POST   /api/v1/mcp/logins/:id/redirect         粘贴回调 URL
DELETE /api/v1/mcp/logins/:id                  取消
POST   /api/v1/sessions/reload                 应用到空闲会话
```

## 已知边界

- 项目级配置要项目被信任；未信任时项目文件既不加载也不能改（页面有提示条）。
- 表单只写它认识的字段，文件里的 `oauth`、`timeout`、`protocol`、`toolExposure` 原样保留。
- 一个项目覆盖了全局条目时，页面显示的启用/暴露会被写进项目文件（决定权在那里），命令与 URL 仍写全局文件。
- 网页端没有 `/mcp` 那样的 TUI 管理器：登录、启用、暴露都在这一页完成，服务器的内部重连由内核负责。
- 项目覆盖（"在这个项目里停用某个全局服务器"）目前只能手写 `<项目>/.milo/mcp.json`；页面会显示并编辑已存在的覆盖，还没有"在本项目停用"的一键入口。
