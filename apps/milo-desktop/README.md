# milo-desktop

milo-web 的 Electron 壳。窗口只做三件事：显示页面、拉起本地 milo-web 服务、做窗口与环境相关的桌面行为。

## 运行

依赖先从仓库根安装（`apps/*` 已在 workspaces 里）：

```sh
npm install --ignore-scripts
node node_modules/electron/install.js
```

开发模式需要 PATH 上有 Node ≥ 22.19（milo-web 的 `engines` 下限）：服务端入口是 `.ts`，由系统 Node 直接跑（Node 的类型擦除）；打包后用 Electron 自带 Node 跑 `.mjs`，不需要外部 Node。

dev 模式会先探测 8787：已有 `milo-web` 的 dev server 就直接复用（工作区临时采用它的 `cwd`，标题会跟着变），没有才自己拉起。复用期间不能切工作区（会弹提示），因为切了也改不了别人的进程。

开发（Vite 5173 + Electron，API 服务由 Electron 自己起在 8787，匹配 Vite 的 `/api` 代理）：

```sh
cd apps/milo-desktop
npm run dev
```

生产模式（同一端口同时托管 API 与静态产物）：

```sh
npm --workspace @earendil-works/milo-web run build
cd apps/milo-desktop
npm start
```

## 打包

产物是 NSIS 安装包，目标机器不需要 Node：服务端用 Electron 自带的 Node 跑 `resources/server/server.mjs`，页面来自 `resources/web`。

```sh
# 仓库根：打一份本地包集（改了 packages/* 之后重跑）
npm run pack:packages -- --out .artifacts/milo-desktop --skip-build

# 出安装包（web + 服务端 + 图标 + NSIS）
npm -w @earendil-works/milo-desktop run dist
```

- `build:web`：`milo-web` 的 Vite 产物 → `apps/milo-web/dist`，打包为 `resources/web`。
- `build:server`：用 esbuild 把 `milo-web/src/server` 打成单个 `server.mjs`（内核、Hono、zod、pi-codemode、pi-mcp external；`agent-browser` 的 client/core 打进 bundle，因为它是私有工作区包、没有编译产物），再按 `apps/milo-web/package.json` 的版本从 `.artifacts` 装生产依赖树到 `apps/milo-desktop/vendor/server/node_modules`。内核 `pi-coding-agent`、`pi-codemode`、`pi-mcp` 取本地包集，不用 registry 上的发布版。
- `icon`：`scripts/make-icon.mjs` 用与界面相同的几何画 512px `build/icon.png`，electron-builder 转成 ICO。
- `extraResources` 里 `vendor/server/node_modules` 单独成一条：electron-builder 会固定跳过拷贝源根目录下的 `node_modules`。
- 产物：`apps/milo-desktop/dist/Milo Setup <version>.exe`（未签名，首次运行会有 SmartScreen 提示）；`npm run dist:dir` 只出 `dist/win-unpacked`，用来快速冒烟。
- 国内网络可设镜像：`ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`、`ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`。

## 结构

```text
src/
  main.mjs            # 生命周期：单实例、窗口、菜单、spawn/重启服务、日志
  browser-host.mjs    # 内置浏览器：WebContentsView panel、loopback bridge、IPC
  server-process.mjs  # 挑端口、spawn（ELECTRON_RUN_AS_NODE）、健康检查、杀进程树
  pages.mjs           # 启动中 / 启动失败两个 data: 页面
  preferences.mjs     # userData/desktop.json 读写
  window-state.mjs    # 窗口 bounds 收敛（换显示器后不落到屏幕外）
  preload.cjs         # contextBridge：窗口控制、平台版本、内置浏览器 IPC 包装
scripts/
  dev.mjs             # Vite + Electron 一起起
```

## 内置浏览器

`main.mjs` 在窗口创建后、agent 服务启动前调用 `startBrowserHost()`：

- 创建 `WebContentsView` 多标签面板，并把状态 / 显示请求 / 快捷键命令通过 IPC 发给页面。
- 在 `127.0.0.1` 起一个带一次性 token 的 loopback bridge，把
  `AGENT_BROWSER_ENABLED` / `AGENT_BROWSER_BRIDGE` / `AGENT_BROWSER_TOKEN`
  注入 milo-web 子进程；没有这三个变量时服务端不会注册浏览器工具。
- 页面折叠只把原生视图收敛成 0 尺寸；标签和 webContents 继续存活，读、点、输入、
  切标签仍然可用。需要看到页面时调 `browser_open` 展开。
- 退出时停 bridge、关标签。`MILO_DESKTOP_BROWSER=0` 可完全关闭内置浏览器。

开发模式如果复用了 8787 上已有的 `milo-web` dev server，那个进程没有 bridge
环境变量，浏览器工具不会出现；先停掉它，让 Electron 自己拉起服务，或重启
dev server 时手动带上这三个变量。

预加载脚本里的浏览器 API 是**内联**实现，而不是 `require("agent-browser/preload")`：
窗口启用了 `sandbox: true`，沙箱 preload 只能 require electron 和少量内建模块。
主进程侧仍用 `agent-browser/main`；打包时 extraResources 会带一份
`packages/agent-browser` 到 `resources/agent-browser` 作为兜底。

## 关键约束

- **页面必须走 http**：前端用相对路径 `fetch` 和 `EventSource`，`file://` 下 origin 为 null，接口与 SSE 都不可用。
- **`MILO_WEB_CWD` 必须显式注入**：默认值是 `process.cwd()`，打包后那是安装目录，agent 会在里面读写。
- **子进程启动后要删掉 `ELECTRON_RUN_AS_NODE`**：否则 agent 用 `process.execPath` 拉起的 worker 会被当成 Node 静默执行（在 `apps/milo-web/src/server/main.ts` 首行）。
- dev 用系统 Node 跑 `.ts`，打包后用 Electron 自带 Node 24（`ELECTRON_RUN_AS_NODE`）跑 `.mjs`，不随包 node.exe。
- 本机装了透明加密客户端时 `.ts` 在磁盘上是密文，只有白名单进程（node、编辑器）能读；Electron 读到密文，所以 dev 不能把 `.ts` 交给 Electron 的 Node。`.mjs/.cjs/.js` 不受影响。

## 当前范围（P0/P1）

- 窗口：无边框，最小化/最大化/关闭由页面自绘（`window.miloDesktop.window`），没有原生标题栏或覆盖层；顶部为拖拽区，macOS 保留交通灯。
- 托盘常驻：关闭窗口只隐藏，托盘菜单可「显示 Milo / 打开工作区… / 退出 Milo」；退出才真正结束进程。
- 工作区：首次启动落在 `文档/Milo`，菜单「文件 → 打开工作区…」（Ctrl+Shift+O）切换并持久化。
- 服务自愈：异常退出按 1s/2s/4s/8s/16s 退避重启，稳定 30 秒后计数清零；超过 5 次显示失败页与日志路径。
- 优雅退出：关窗前 `POST /api/v1/shutdown`，等内核 dispose（会话 JSONL 落盘）再退出；超时才杀进程树。
- 安全：服务只绑 `127.0.0.1`；`Origin` 必须与 `Host` 一致，`Sec-Fetch-Site: cross-site` 直接 403；托管静态产物的模式额外校验 `Host`（防 DNS rebinding）。本机进程不带 Origin，不受限（它本来就有同等权限）。
- 渲染进程崩溃自动 reload（单次运行最多 2 次）。
- 日志：`%APPDATA%/Milo/logs/main.log`，服务 stdout/stderr 也写进去。
- 外链：新窗口与跨源导航一律交给系统浏览器。
- 窗口位置/尺寸持久化，换显示器后自动收敛。
- 内置浏览器：多标签面板 + loopback bridge；浏览器工具只在 bridge 可用时注册。
  折叠面板不销毁标签，工具能力继续可用；截图仍要求面板可见。

## 未做（P2/P3）

- 签名与自动更新：安装包未签名，也没有更新通道。
- 完成通知、自动更新。
- macOS：签名、GUI 启动时的 PATH 修正。
- 浏览器下载、文件上传、cookie/存储管理；截图在对话里的内嵌预览。
