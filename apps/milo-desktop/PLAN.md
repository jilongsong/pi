# Milo 桌面端方案（Electron）

状态：方案待确认。已有代码是 P0/P1 骨架（见下），本方案在它之上补齐桌面行为、打包、更新和发布。
参考实现：`E:\agent\ai-chatbot\apps\sime-desktop`（下称 sime）。

## 1. 结论

架构不变，Electron 只做壳：

```text
Electron 主进程（窗口 / 菜单 / 日志 / 更新）
   └─ 子进程：milo-web 的 Hono 服务（Electron 自带 Node 跑，监听 127.0.0.1）
          ├─ 同源托管 `vite build` 的静态产物
          └─ /api/v1/*：pi-coding-agent 会话 + SSE
窗口加载 http://127.0.0.1:<port>/ ，页面用相对路径 fetch / EventSource
```

不把 Hono app 合并进主进程：agent 跑一轮可能几分钟、可能 OOM、可能被工具卡死；子进程崩了主进程能重启它（已有 `serverProcess` + 退避重启），主进程崩了整个应用就没了。代价是 IPC 走 HTTP、要多管一个进程的生命周期，这已经在现有代码里付过了。

## 2. 现状盘点

`apps/milo-web`（未入库，`??`）：

- Vite + React 19 SPA，Hono 服务在 `src/server/main.ts`，SSE 在 `/api/v1/session/events`。
- `MILO_WEB_WEB_ROOT` 已支持同源托管静态产物；`MILO_WEB_CWD` 已支持显式工作区。
- 页面用相对路径 fetch + `EventSource`，没有桌面相关代码（无 `window.miloDesktop` 判断）。

`apps/milo-desktop`（未入库，`??`）：已有 P0/P1 骨架

| 文件 | 已有 |
|---|---|
| `src/main.mjs` | 单实例、窗口 bounds 持久化、菜单、spawn/重启服务、loading/failure 页、外链外跳、日志 |
| `src/server-process.mjs` | 挑空闲端口、`ELECTRON_RUN_AS_NODE` spawn、健康检查、杀进程树 |
| `src/pages.mjs` / `preferences.mjs` / `window-state.mjs` / `preload.cjs` | 完整 |
| `scripts/dev.mjs` | Vite + Electron 一起起 |

缺口：打包与更新、桌面化的页面适配（标题栏/快捷键/通知/右键菜单）、若干安全与生命周期问题、单测与 CI。

## 3. 必须修的现存问题（P0）

按严重程度：

1. **服务监听所有网卡**。`@hono/node-server` 的 `serve({ fetch, port })` 不传 `hostname` 时 Node 默认监听 `::`，同局域网可直接访问无鉴权的 agent（能执行 bash）。改为 `hostname: "127.0.0.1"`。
2. **无跨源校验**。dev 固定 8787，任何网页都能 `POST /api/v1/session/prompt`。加中间件：有 `Origin` 时必须等于本机 origin，`Sec-Fetch-Site` 为 `cross-site` 拒绝，`Host` 不是 `127.0.0.1:<port>` 拒绝（防 DNS rebinding）。本机其他进程能调不算漏洞（等于本机 CLI 权限），写进注释即可。
3. **`ELECTRON_RUN_AS_NODE` 没被删**。两个 README 都写「server entry 在首行删除」，代码里没有。子进程环境里留着它，任何通过 `process.execPath` 拉起的 electron.exe 会被静默当 Node 跑。在 `src/server/main.ts` 首行 `delete process.env.ELECTRON_RUN_AS_NODE;`（或改成主进程 spawn 时只在 argv 前置 `--` 之外单独处理）。
4. **退出是 `taskkill /F`**，内核可能来不及把最后一条消息写进 JSONL。加 `POST /api/v1/shutdown`（内部调用 `sessions.dispose()` 后 `server.close()`），主进程先请求，500ms 超时再杀树。
5. **renderer 崩溃无恢复**。加 `render-process-gone` / `unresponsive` 处理：reload 一次，连续失败显示失败页。
6. `webPreferences` 补 `spellcheck: false`、`backgroundThrottling: false`（流式 token 在后台窗口不落帧，sime 踩过，见其 `src/main.cjs:2400` 注释）；打包后 `devTools: false`。
7. **日志无轮转**，`%APPDATA%/Milo/logs/main.log` 只追加。按 1MB 轮转保留 3 份。
8. 首次使用 `grep`/`find` 时内核会联网从 GitHub 下载 `rg`/`fd`（`packages/coding-agent/src/utils/tools-manager.ts`）。桌面端要么在安装包里预置到 `~/.milo/agent/bin`，要么首次失败时给出明确文案。先做后者。
9. `apps/*` 被 `biome.json` 的 `!!apps` 排除，desktop 的 `.mjs` 不在 `npm run check` 覆盖内。给 `apps/milo-desktop` 加 `node --test`（纯模块单测），别指望根检查。

## 4. 分阶段任务

### P0 壳的健壮性（约 1 天）

- `milo-web/src/server/main.ts`：`hostname: "127.0.0.1"`；Origin/Sec-Fetch-Site/Host 中间件；`POST /api/v1/shutdown`；删除 `ELECTRON_RUN_AS_NODE`；CSP 头（仅设置 `MILO_WEB_WEB_ROOT` 时注入，dev 交给 Vite）。
- `milo-desktop/src/main.mjs`：优雅停机、renderer 崩溃恢复、日志轮转、`backgroundThrottling`。
- 单测：`window-state.mjs`（多显示器收敛）、`preferences.mjs`（坏文件回退）、`server-process.mjs`（挑端口、健康检查超时）、`pages.mjs`（转义）。

验收：`npm run dev` 正常；杀掉 server 进程后 1s/2s/4s 内自动重启；退出后 `~/.milo/agent/sessions` 里没有半截 JSONL。

### P1 桌面化前端（约 1.5 天）

Electron 侧：

- 窗口：Windows/Linux `titleBarStyle: "hidden"` + `titleBarOverlay`（颜色跟 `nativeTheme`），macOS `hiddenInset`。`titleBarOverlay` 的尺寸由 preload 暴露给页面，和 sime 的 `getTitleBarOverlayOptions()` 一样处理「只置 null 时窗控不消失」的已知偏差。
- 菜单：`文件 → 新建会话`（CmdOrCtrl+N）、`打开工作区…`（已有）、`打开日志文件`、`检查更新…`（P3 接）、`关于`。菜单项通过 IPC 发命令给页面，不直接操作 DOM。
- 通知：`window.miloDesktop.notify({ title, body })`，Windows 必需 `app.setAppUserModelId(...)`；窗口聚焦时不打扰，10s 内最多 5 条（参考 sime `notify.cjs` + `notification-retainer.cjs`，Electron 实例被 GC 后 click 就丢了）。
- 右键菜单：选中文本、链接（复制/在浏览器打开）、输入框（剪切/复制/粘贴），用 `context-menu` 事件 + `Menu.popup`。
- 阻止「把文件拖进窗口直接替换页面」：`will-navigate` 已兜底，再在页面层 `dragover/drop` preventDefault。

milo-web 侧（保持纯 Web 可用，`window.miloDesktop === undefined` 时全部 no-op）：

- `src/web/desktop.ts`：`isDesktop()`、`onCommand()`、`notify()`；类型声明放 `vite-env.d.ts`。
- 顶栏拖拽区：Thread 的面包屑行左侧一条 40px 高的 `-webkit-app-region: drag` 条，内部交互元素 `no-drag`；mac 左侧留 80px 给红绿灯，Win 右侧留 `controlsWidth`。
- 快捷键接命令：Cmd+N 新建会话、Cmd+Shift+O 换工作区、Cmd+, 打开工作区。
- 轮次结束/失败且 `document.hidden || !document.hasFocus()` 时发通知，标题用会话名。
- 窗口标题跟随会话名（`page-title-updated` 或显式 IPC）。

验收：拖窗、双击标题区最大化、快捷键、后台完成通知、外链走系统浏览器、web 端 `npm run dev` 行为不变。

### P2 打包（约 2–3 天）

1. **服务产物**：`apps/milo-desktop/tsconfig.server.json`（extends milo-web/tsconfig，`module/moduleResolution: nodenext`、`noEmit: false`、`rewriteRelativeImportExtensions: true`、`rootDir: src`、`include: server + contract`）。产物是 5 个 `.js`，已验证可直接在 Node 24 跑，导入被改写成 `.js`。
   - 不要用 esbuild 打包：本机 esbuild（0.28.2）读任何文件都返回乱码（`Unexpected "\u0a11"`，CLI 同样），原因未查；而且 pi-coding-agent 有 `createRequire("quickjs-wasi/quickjs.wasm")`、jiti 动态加载、`getPackageDir()` 依赖真实包目录，bundle 化会踩一串坑。
   - 产物目录写 `package.json`：`{"type":"module","private":true}`，否则 `.js` 被当 CJS。
2. **运行时依赖树**：不要拷仓库根的 `node_modules`（含 devDeps、workspace 软链、本机平台的 native 构建）。用仓库已有脚本：
   - `scripts/pack-packages.mjs --out .artifacts/milo-desktop --skip-build` → `readArtifactSet()`；
   - 在 `vendor/server/` 先写一份精简 `package.json`（`hono`、`@hono/node-server`、`zod`，版本与 milo-web 一致，`type: module`），再调 `wireConsumer({ artifactSet, consumerDirectory, packageNames: ["@earendil-works/pi-coding-agent"] })`；
   - `npm install --ignore-scripts --omit=dev --include=optional --no-audit --no-fund`（`local-package-install.mjs` 同款参数）。
   - 装完删掉 `@earendil-works/pi-coding-agent` 的 `docs/ examples/ schemas/`（运行时只用 `dist/` 和 `package.json`），并断言没有 `node_modules/typescript`、`vitest` 等 devDeps。
   - 这一步需要联网装 registry 依赖；离线构建时退化为「从仓库 `node_modules` 按运行时闭包拷实体目录」，实现放在 `scripts/prepare-server.mjs` 里作为 `--offline` 分支。
3. **electron-builder**（`apps/milo-desktop/package.json` 的 `build` 段）：

```jsonc
{
  "appId": "com.earendil.milo",
  "productName": "Milo",
  "directories": { "buildResources": "build", "output": "dist" },
  "files": ["src/**/*", "package.json"],
  "extraResources": [
    { "from": "vendor/server", "to": "server",
      "filter": ["**/*", "!**/*.map", "!**/*.d.ts", "!**/*.ts", "!**/docs/**", "!**/examples/**", "!**/schemas/**"] },
    { "from": "../milo-web/dist", "to": "web" },
    { "from": "build/icon.png", "to": "build/icon.png" }
  ],
  "asar": true,
  "asarUnpack": ["**/*.node"],
  "npmRebuild": false,
  "electronLanguages": ["zh-CN"],
  "compression": "maximum",
  "win": { "icon": "build/icon.ico", "target": [{ "target": "nsis", "arch": ["x64"] }] },
  "mac": { "icon": "build/icon.icns", "target": ["dmg"], "category": "public.app-category.productivity",
           "hardenedRuntime": true, "entitlements": "build/entitlements.mac.plist" },
  "nsis": { "oneClick": false, "allowToChangeInstallationDirectory": true,
            "createDesktopShortcut": true, "createStartMenuShortcut": true, "shortcutName": "Milo" }
}
```

   - `electron-squirrel-startup` 不需要：NSIS 不是 Squirrel（sime 那条 `require` 是历史遗留）。
   - macOS `entitlements.mac.plist` 需要 `com.apple.security.cs.allow-jit`（Electron 的 V8）。
   - 图标：`apps/milo-web/public/logo.png` 生成 `.ico`/`.icns`，脚本参考 sime `scripts/prepare-icons.ps1`。
4. **打包前置**：`dist` 构建（`npm --workspace @earendil-works/milo-web run build`）+ `tsc` 产物 + 依赖树 + 图标，全部串进 `scripts/build-server.mjs`；`npm run dist` 一键出安装包。
5. **`scripts/verify-pack.mjs`**（对应 sime `verify-pack.cjs` 的最小版）：extraResources 齐全、`server/server/main.js` 能起且 `/api/v1/session` 返回 200、asar 里没有 `.ts`、依赖树没有 devDeps、安装包体积上限。
6. **冒烟**：`electron-builder --dir` 产物直接 `npm start`，走一遍「新装 → 选工作区 → 发一条消息 → 换模型 → 重启恢复会话」。

验收：`npm run dist` 产出 `Milo-Setup-<version>.exe`；装到干净机器上，不装 Node 也能跑；断网能起服务（只有模型调用失败）。

### P3 更新与发布（约 1–2 天）

- `electron-updater`，generic provider，feed 地址放 `release.config.json`（打包机只执行，不依赖环境变量，参考 sime `scripts/load-release-config.cjs` 的思路）。
- 状态机（idle/checking/available/downloading/downloaded/error）+「检查更新」菜单 + 启动 45s 后静默检查 + 4h 间隔；已通知版本落盘去重（sime `updater.cjs` 的 `NOTIFIED_STORE_FILENAME`）。
- 发布物：`latest.yml` + 安装包 + blockmap 上传到 feed 根路径；注意老客户端只请求根路径，别加产品前缀。
- 签名与公证：Windows 可先不签（只影响 SmartScreen 提示）；mac 必须 Developer ID + `notarytool`，否则 Gatekeeper 直接拦。
- GitHub Actions：`windows-latest` 上 `npm ci --ignore-scripts` → `npm run build` → `npm run dist`，产物上传 artifacts；mac job 用证书 secret，PR 上只做 `--dir` 冒烟。

### P4 打磨（约 2 天，按需）

- 托盘 +「关闭到托盘」偏好（sime `window-behavior.cjs` 的 `shouldHideOnClose`/`shouldStartHidden`），开机自启（`auto-launch.cjs`）。
- `milo://` 协议（Windows `setAsDefaultProtocolClient(protocol, process.execPath, [appPath])` + `second-instance` 解析 argv，mac `open-url`）。
- 关于面板、检查更新入口、错误上报（可选，先不上）。
- Playwright `_electron` 端到端（新增 devDep；仓库目前没有 Playwright，标为可选）。

## 5. 安全清单

- 绑定 `127.0.0.1`，随机端口（已做），Host/Origin/Sec-Fetch-Site 校验。
- 打包页面加 CSP：`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; connect-src 'self'`。LiquidGlass 用的是 style 属性，`unsafe-inline` 只给 style。dev 不注入（Vite HMR 需要）。
- `webPreferences`: `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`（已做）+ 上面 P0 的补充；不启用 `remote`。
- 外链只走 `shell.openExternal` 且限 `https?:|mailto:`（已做）；新窗口一律 deny（已做）。
- 工作区路径必须 `isDirectory`（已做）；日志不写 prompt 全文。
- 凭据仍在内核的 `~/.milo/agent/auth.json`，桌面壳不读不传。

## 6. 测试与验收

- 单测（`node --test`）：窗口 bounds、偏好读写、挑端口/健康检查、页面转义、`serializeError`。
- 手测矩阵：Win10/Win11、macOS（Intel 与 Apple Silicon）、深/浅色、双屏拔插、断网、server 崩溃、renderer 崩溃、任务栏/桌面快捷方式、中文 IME。
- 回归：`apps/milo-web` 的 `npm run dev`、`mock.html`、`showcase.html` 不受桌面改动影响（desktop 相关代码必须能在纯浏览器下 no-op）。

## 7. 参考自 sime-desktop 的具体位置

| 要解决的问题 | sime 文件 |
|---|---|
| 窗口创建、`titleBarStyle`/`titleBarOverlay`、`backgroundThrottling` | `src/main.cjs`（1795–1830、2400–2425） |
| 退出清理、`window-all-closed`、托盘后的关闭语义 | `src/main.cjs` 2754、2783；`src/window-behavior.cjs` |
| 自动更新状态机、更新通知去重 | `src/updater.cjs`、`src/update-notes.cjs` |
| 系统通知（后台才提醒、节流、click 保留） | `src/notify.cjs`、`src/notification-retainer.cjs` |
| 开机自启 | `src/auto-launch.cjs` |
| 偏好读写（原子写、坏文件回退） | `src/desktop-preferences.cjs`（milo 已简化实现） |
| 协议注册与 argv/open-url 消费 | `src/main.cjs` 1931、2272、2663 |
| 打包校验、发布配置外置、CI 密钥 | `scripts/verify-pack.cjs`、`scripts/load-release-config.cjs`、`scripts/run-with-secrets.cjs` |
| electron-builder 的 NSIS/语言/压缩选项 | `package.json` 的 `build` 段 |

不借鉴：`prepare-python-runtime.cjs`、`prepare-node-runtime.cjs`、`browser-panel.cjs`、`browser-bridge.cjs`（milo 没有 Python / 不用随包 Node / 不内嵌浏览器面板）。

## 8. 风险

| 风险 | 影响 | 处理 |
|---|---|---|
| Electron 45 的 Node 是否默认开 type stripping | dev 模式直接跑 `main.ts` 会失败 | 先手动验证一次；兜底是从一开始就走 tsc 产物（P2 已产出），dev 也用 `vendor/server` |
| 本机 esbuild 读文件异常 | 不能用 esbuild 打包 | 已改用 tsc；若后续要 bundle，先查是否杀软/EDR 拦截 |
| `npm install` 依赖网络、锁文件漂移 | 打包不可复现 | 复用 `pack-packages` 产物 + 固定版本；记录 lock 哈希；离线分支拷仓库依赖 |
| `rg`/`fd` 首次联网下载 | 无网环境下 grep/find 不可用 | 预置到安装包或明确提示（P0 第 8 条） |
| Windows 上 `backdrop-filter`/LiquidGlass 性能 | 滚动掉帧 | 已有非玻璃降级路径，保留；必要时打包后关掉液体效果 |
| 未签名的 Windows 安装包 | SmartScreen 警告 | P3 决定是否买证书 |

## 9. 顺序与工作量

| 阶段 | 内容 | 估计 |
|---|---|---|
| P0 | 安全、生命周期、日志、renderer 恢复、单测 | 1 天 |
| P1 | 标题栏、快捷键、通知、右键菜单、窗口标题 | 1.5 天 |
| P2 | tsc 服务产物、依赖树、electron-builder、verify-pack | 2–3 天 |
| P3 | 自动更新、签名、CI 发布 | 1–2 天 |
| P4 | 托盘/自启/协议/e2e | 2 天 |

先做 P0（现在就能跑起来验证），P2 是里程碑（能给别人装），P1 可以和 P2 并行。
