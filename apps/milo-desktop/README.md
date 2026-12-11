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

## 结构

```text
src/
  main.mjs            # 生命周期：单实例、窗口、菜单、spawn/重启服务、日志
  server-process.mjs  # 挑端口、spawn（ELECTRON_RUN_AS_NODE）、健康检查、杀进程树
  pages.mjs           # 启动中 / 启动失败两个 data: 页面
  preferences.mjs     # userData/desktop.json 读写
  window-state.mjs    # 窗口 bounds 收敛（换显示器后不落到屏幕外）
  preload.cjs         # contextBridge，目前只暴露平台与版本
scripts/
  dev.mjs             # Vite + Electron 一起起
```

## 关键约束

- **页面必须走 http**：前端用相对路径 `fetch` 和 `EventSource`，`file://` 下 origin 为 null，接口与 SSE 都不可用。
- **`MILO_WEB_CWD` 必须显式注入**：默认值是 `process.cwd()`，打包后那是安装目录，agent 会在里面读写。
- **子进程启动后要删掉 `ELECTRON_RUN_AS_NODE`**：否则 agent 用 `process.execPath` 拉起的 worker 会被当成 Node 静默执行（在 `apps/milo-web/src/server/main.ts` 首行）。
- dev 用系统 Node 跑 `.ts`，打包后用 Electron 自带 Node 24（`ELECTRON_RUN_AS_NODE`）跑 `.mjs`，不随包 node.exe。
- 本机装了透明加密客户端时 `.ts` 在磁盘上是密文，只有白名单进程（node、编辑器）能读；Electron 读到密文，所以 dev 不能把 `.ts` 交给 Electron 的 Node。`.mjs/.cjs/.js` 不受影响。

## 当前范围（P0/P1）

- 工作区：首次启动落在 `文档/Milo`，菜单「文件 → 打开工作区…」（Ctrl+Shift+O）切换并持久化。
- 服务自愈：异常退出按 1s/2s/4s/8s/16s 退避重启，稳定 30 秒后计数清零；超过 5 次显示失败页与日志路径。
- 优雅退出：关窗前 `POST /api/v1/shutdown`，等内核 dispose（会话 JSONL 落盘）再退出；超时才杀进程树。
- 安全：服务只绑 `127.0.0.1`；`Origin` 必须与 `Host` 一致，`Sec-Fetch-Site: cross-site` 直接 403；托管静态产物的模式额外校验 `Host`（防 DNS rebinding）。本机进程不带 Origin，不受限（它本来就有同等权限）。
- 渲染进程崩溃自动 reload（单次运行最多 2 次）。
- 日志：`%APPDATA%/Milo/logs/main.log`，服务 stdout/stderr 也写进去。
- 外链：新窗口与跨源导航一律交给系统浏览器。
- 窗口位置/尺寸持久化，换显示器后自动收敛。

## 未做（P2/P3）

- 打包：server bundle（esbuild）+ `extraResources` + electron-builder NSIS。
- 工具审批：当前 agent 对 `bash`/`write` 默认放行。
- 自定义标题栏（`titleBarStyle: hiddenInset` + 拖拽区）、托盘、完成通知、自动更新。
- macOS：签名、GUI 启动时的 PATH 修正。
