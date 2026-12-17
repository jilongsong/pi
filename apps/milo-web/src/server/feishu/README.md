# 飞书连接器

把飞书群/私聊接成一个 Milo 会话：群里 @ 机器人提问（可以带图片和文件），回答以流式卡片回帖，
运行产出的文件也会发到群里，工具审批可以直接在飞书里点。

不需要公网域名、不需要证书，用官方的 **长连接**（WebSocket 由本进程主动连出去）。

## 在架构里的位置

「能力库 → 连接器」是一个列表，飞书是其中的一张卡。列表与详情分开，所以再加企业微信、钉钉时
只多一张卡：

```
contract/connectors.ts     ConnectorSummary / ConnectorDetail / patch·toggle·test 的请求形状
server/connectors.ts       注册表：ConnectorDriver 接口 + 飞书驱动
server/feishu/             飞书自己的实现（本目录）
web/components/ConnectorsView.tsx      列表 → 详情 → 返回
web/components/FeishuConnectorPanel.tsx 飞书的设置面板
```

新增一个连接器 = 写它自己的驱动 + 在 `Connectors` 构造函数里加一行。路由 `/api/v1/connectors/:id*`
不用动，因为它只认 `ConnectorDriver`。

## 链路

```
飞书群消息 ──WS──> connection.ts ──> inbound.ts (去重 / @ 门槛 / 命令 / 附件解析)
                                        │
                                        ▼
                              connector.ts ──> attachments.ts（图片→prompt images，文件→inbox）
                                        │
                                        ▼
                              SessionHost.createRemote() → 一个 Milo 会话
                                        │                    │
                     approval 事件 <────┘                    │ UiEvent: delta / artifact / status
                            │                                 ▼
                     approval-cards.ts                  outbound.ts (StreamCard)
                            │                                 │ artifact → im.image/file.create
                            └──── 卡片按钮 ──WS──> card.action.trigger ──> decideApproval
                                                              │
                                                     im.v1.message.patch 每次 700ms
```

一个群（或一个话题 `thread`）对应一个会话；`/new` 换一个，老的留在 Milo 里。会话与页面共享同一份核心逻辑：工具、审批、任务、模型设置都是同一套，飞书只是另一个入口。

## 文件

| 文件 | 负责 |
|---|---|
| `api.ts` | 飞书 HTTP：发消息、回帖、改消息、读机器人信息。SDK 只在这里出现 |
| `connection.ts` | 长连接：WSClient 生命周期、事件注册、状态回调 |
| `inbound.ts` | 纯规则：载荷归一化、`event_id` 去重、@ 门槛、`/命令`、绑定键 |
| `outbound.ts` | 流式卡片：节流合并、终态收敛、卡片坏了自动降级纯文本 |
| `card.ts` | 卡片 JSON：流式卡、审批卡、已处理卡、帮助卡 |
| `approval-cards.ts` | 审批卡片与 Milo 待审批请求的双向桥接 |
| `attachments.ts` | 入站附件：图片转 base64 交给模型，文件落到 `feishu/inbox/<session>/` |
| `lark-user.ts` | lark MCP 的用户身份：token 文件、过期判断 |
| `config.ts` | `~/.milo/agent/feishu/{config,bindings}.json`，原子写，密钥留空即保留 |
| `connector.ts` | 组装：会话映射、按群串行、事件 → 卡片 |

## 部署前提（飞书开放平台）

1. 自建应用 → 凭证与基础信息：拿 `App ID` / `App Secret`。
2. **事件订阅**：选「**长连接**」，不要填 URL。勾选：
   - `im.message.receive_v1`（收消息）
   - `card.action.trigger`（卡片按钮回调）
3. 权限：
   - `im:message`、`im:message:send_as_bot`（收发）
   - `im:chat:readonly`（读群信息，可选）
   - 要读文档/表格/日历，再加对应的 scope（见 Milo「能力库 → MCP 服务器」里 lark 的报错链接）
4. **卡片回调**：在「事件与回调 → 回调配置」里同样选长连接，并勾选 `card.action.trigger`。
5. 把机器人拉进群，`@` 它说话。群聊策略默认「@ 才答」。

## 附件

**收到**（`message_type` 为 `image` / `file` / `post` / `media`）：

- 图片：最多 4 张，作为 prompt 图片直接给模型（png/jpeg/webp/gif，别的类型跳过并记一条警告）；
- 文件：最多 3 个、单个 20MB，写到 `~/.milo/agent/feishu/inbox/<会话id>/<消息尾号>-<原名>`，
  提示里附上绝对路径，模型用自己的工具读；
- 富文本（post）按段落拍平成文本，里面的图片同样收进来；
- 下载失败只记警告，问题照常送达。

**发出**：一次回答里模型登记的产物（`preview_file` 之类）最多 3 个，结束时图片走
`im.v1.image.create`、其它走 `im.v1.file.create`，再作为消息发到群里。单个失败只记一条警告。

## 文档搜索的用户身份

`docx_builtin_search` 这类接口只接受 **user_access_token**（应用身份会被拒）。

1. 用你自己的 OAuth 流程（或开放平台 API 调试台）拿到 `user_access_token`，最好同时拿到 `refresh_token`；
2. 在「连接器 → 飞书 → 文档搜索的用户身份」里粘贴并保存；
3. token 存在 `~/.milo/agent/feishu/lark-user.json`，`mcp/lark-mcp/launch.mjs` 启动 lark MCP 时读取它并传 `-u`；
4. 快过期时（提前 5 分钟判定）服务端用 `refresh_token` 自动续期，续期失败会在「最近事件」里留一条警告。

没有 token 时，只有需要用户身份的接口会报「当前未配置 userAccessToken」，其余照常。

### 扫码授权（不用手动找 token）

1. 开放平台 → 安全设置 → 重定向 URL，登记
   `http://127.0.0.1:8787/api/v1/connectors/feishu/oauth/callback`（端口按实际改）；
2. 页面上把同一个地址填进「重定向地址」，点 **用飞书授权（可扫码）**；
3. 浏览器打开飞书登录页，用手机扫码登录 → 同意授权 → 跳回本机，页面显示「授权完成」；
4. 服务端拿到 code，换成 token 对写进 `lark-user.json`，之后自动续期。

注意两点：

- **扫码在桌面浏览器里完成**：跳转由桌面浏览器跟随，`127.0.0.1` 才可达；用手机相机扫到的链接会把回调送到手机，手机访问不到本机端口。
- 重定向地址必须与登记值**逐字一致**（含端口与路径），否则飞书会拒绝跳转。

状态（`state`）由本进程生成、10 分钟有效、只能用一次；回调带上未知或过期的 state 会被拒绝，
返回的页面会写明原因。

## 命令

| 命令 | 作用 |
|---|---|
| `/new` | 换一个新会话（旧会话保留在 Milo 侧栏） |
| `/stop` | 中止当前回答 |
| `/status` | 当前会话 id、模型、目录、待审批数、收到多少条消息 |
| `/help` | 命令说明 |

## 配置

页面：能力库 → **飞书**。等价于 `~/.milo/agent/feishu/config.json`：

```json
{
  "appId": "cli_…",
  "appSecret": "…",
  "projectPath": "F:\\workspace\\pi",
  "groupPolicy": "mention",
  "streamingCard": true,
  "approvalCards": true,
  "enabled": true
}
```

- `projectPath`：新会话建在哪个目录，留空用当前项目。
- `groupPolicy`：`mention`（默认，群里要 @）或 `all`（所有消息都答，慎用）。
- `streamingCard`：关掉后回答走纯文本消息，每个回答一条。
- `approvalCards`：关掉后审批只在 Milo 页面弹。

## HTTP 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/v1/connectors` | 所有连接器的摘要（列表页用） |
| GET | `/api/v1/connectors/feishu` | 配置 + 绑定 + 最近事件 + 用户身份状态 |
| PUT | `/api/v1/connectors/feishu` | 保存配置（密钥/token 留空即保留），凭证变了会重建长连接 |
| POST | `/api/v1/connectors/feishu/toggle` | `{enabled}` 启停 |
| POST | `/api/v1/connectors/feishu/test` | `{target}` 发一张测试卡片到该 chat |

## 行为细节（都是刻意的）

- **去重**：飞书会重试事件，`event_id` 保留 10 分钟、上限 1000 条，重投直接被丢。
- **串行**：同一个群的消息进同一个队列，不会因为两条消息同时到而产生两个并发回答。
- **节流**：卡片补丁最快 700ms 一次，永远带最新全文——一串 delta 只花一次请求。
- **降级**：卡片建不出来（权限/格式问题）就自动改用纯文本，回答不会丢。
- **审批双写**：页面和飞书都能答，先答的生效；后答的一方会看到「已在别处处理」。
- **不抢当前会话**：飞书建的会话进侧栏但不切换页面正在看的会话。
- **断线**：SDK 自己重连，页面状态会显示「连接中」并在 2 秒后刷新。

## 排错

看页面上的「最近事件」，或：

```bash
curl -s http://127.0.0.1:8787/api/v1/connectors/feishu | head -c 800
```

| 现象 | 原因 |
|---|---|
| 状态一直「未启用」 | `enabled` 为 false，或凭证为空（页面开关在凭证填好前是禁用的） |
| 「缺少 app_id 或 app_secret」 | 只存了其中一个；保存时密钥留空表示保留旧值 |
| 出错：`Invalid app credentials` | 凭证错了，或应用被停用 |
| 群里有消息但没反应 | 群里没 @ 机器人（策略是 mention）；或事件订阅没勾 `im.message.receive_v1` |
| 卡片点了没反应 | 回调配置没勾 `card.action.trigger`，或该审批已超时（5 分钟） |
| 只有文字没有卡片 | 应用没有卡片消息权限，或 `streamingCard` 关了 |
