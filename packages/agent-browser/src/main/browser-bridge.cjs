'use strict';

/**
 * 内置浏览器的「agent 侧」控制桥。
 *
 * 为什么需要它：
 *   浏览器视图活在 Electron 主进程里（browser-panel.cjs），而 agent 的工具通常跑在
 *   另一个 Node 进程里（Next.js 服务、CLI、独立 agent 进程）—— 两者不同进程。直接让工具通过 IPC 调主进程不成立
 *   （IPC 是 Electron 渲染进程 ↔ 主进程的通道），所以在主进程起一个**仅本机可达**的
 *   loopback HTTP 服务，工具侧用 fetch 调它。
 *
 * 安全边界（三条缺一不可）：
 *   1. 只监听 127.0.0.1，端口随机（不占用固定端口，避免与其他服务冲突）；
 *   2. 每次启动生成一次性 token（Bearer），注入 agent 子进程的 env —— 本机其他进程
 *      即使扫到端口，没有 token 也无法驱动浏览器（防同机恶意脚本读 cookie/页面）；
 *   3. 不接受任意 URL 之外的执行能力越界：evaluate 走面板的脚本长度上限，
 *      导航走 browser-panel 的 scheme 白名单。
 *
 * 接口形态统一为 { ok, data } / { ok, error: { code, message } }，
 * 工具侧只需判断 ok 就能给出「做成了 / 为什么没做成」，不需要解析 HTTP 状态码语义。
 */

const crypto = require('node:crypto');
const http = require('node:http');

const DEFAULT_HOST = '127.0.0.1';
const MAX_BODY_BYTES = 1024 * 1024;
const REQUEST_TIMEOUT_MS = 60_000;

/** 面板未打开时也允许的端点：打开本身、查看标签/状态 */
const ALLOWED_WHEN_CLOSED = new Set(['/open', '/tabs', '/tabs/open', '/state', '/health']);

/** 已实现的全部端点：用于把「路径写错」与「面板未打开」区分成 404 / 409 */
const KNOWN_ENDPOINTS = new Set([
  '/state',
  '/back',
  '/forward',
  '/reload',
  '/close',
  '/text',
  '/snapshot',
  // 切块读取：把页面变成语义块，与 /snapshot（找可点元素）分工，不互相替代
  '/read',
  '/screenshot',
  '/open',
  '/navigate',
  '/click',
  '/type',
  '/scroll',
  '/wait',
  '/evaluate',
  // 新增操作/诊断原语（需激活标签，不允许在面板未打开时调用）
  '/hover',
  '/press',
  '/select',
  '/console',
  '/network',
  '/dialogs',
  '/dialog-policy',
  '/bounds',
  '/tabs',
  '/tabs/open',
  '/tabs/close',
  '/tabs/activate',
]);

/** 直接映射到 panel 方法的无参动作 */
const SIMPLE_ACTIONS = {
  '/state': 'getState',
  '/back': 'back',
  '/forward': 'forward',
  '/reload': 'reload',
  '/close': 'close',
  '/text': 'getText',
  // ⚠️ /screenshot 已从无参动作挪走：它现在接受 fullPage / selector（见 switch）
  '/tabs': 'listTabs',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    // 同机调用不需要 CORS，也避免被浏览器页面探测到
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf-8');
      if (!raw.trim()) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

/** 常量时间比较：避免通过响应耗时猜测 token */
function timingSafeEqual(a, b) {
  const left = Buffer.from(String(a ?? ''));
  const right = Buffer.from(String(b ?? ''));
  if (left.length !== right.length || left.length === 0) return false;
  return crypto.timingSafeEqual(left, right);
}

function extractToken(req) {
  const header = req.headers.authorization;
  if (typeof header === 'string' && /^Bearer\s+/i.test(header)) {
    return header.replace(/^Bearer\s+/i, '').trim();
  }
  const custom = req.headers['x-sime-browser-token'];
  if (typeof custom === 'string') return custom.trim();
  return '';
}

/**
 * 创建控制桥。
 *
 * @param {object} options
 * @param {object} options.panel   browser-panel 实例（createBrowserPanel 的返回）
 * @param {string} [options.token] 固定 token（测试用）；缺省随机生成
 * @param {string} [options.host]  监听地址，默认 127.0.0.1（不要改成 0.0.0.0）
 * @param {Function} [options.log]
 */
function createBrowserBridge(options = {}) {
  const panel = options.panel;
  if (!panel || typeof panel !== 'object') {
    throw new Error('createBrowserBridge requires a panel instance');
  }
  const host = options.host || DEFAULT_HOST;
  const token = options.token || crypto.randomBytes(24).toString('hex');
  const log = typeof options.log === 'function' ? options.log : () => {};

  let server = null;
  let listening = null;
  let port = 0;

  /**
   * AI 是否被允许读取浏览器内容。
   *
   * 默认 false（不授权）：浏览器是外部世界，可能带登录态与内部数据；
   * 「没收到渲染层推送」必须等价于「用户没同意」，不能默认放行。
   * 渲染层在挂载与偏好变化时通过 IPC（sime:browser-ai-read）推一次真值（见 browser-window.tsx）。
   */
  // options.aiReadEnabled 只给测试与调试用；生产路径由渲染层推送
  let aiReadEnabled = options.aiReadEnabled === true;

  /**
   * 是否允许 AI「自动展开」被收起的面板（用户偏好，默认允许）。
   *
   * 只约束 revealOnly 的 /open：模型显式调 browser_open（用户让它打开网页）不受影响。
   * 与 aiReadEnabled 一样只能走进程内 setAutoReveal，不开放 HTTP 端点。
   */
  let autoRevealEnabled = options.autoRevealEnabled !== false;

  async function dispatch(pathname, body) {
    // 未知路径优先报 404：把它和「面板没打开」区分开，排障时才知道该改代码还是该先 open。
    if (!KNOWN_ENDPOINTS.has(pathname)) {
      const error = new Error(`unknown browser bridge endpoint: ${pathname}`);
      error.statusCode = 404;
      error.code = 'not-found';
      throw error;
    }

    // ── AI 读取授权闸 ─────────────────────────────────────────────
    // bridge 只服务 AI（UI 通过 IPC 的 onStateChange 拿状态，不走这里），
    // 所以关闭时可以全线拦截，不必区分「读」与「控制」。
    // 403 + AI_DISABLED：工具侧能直接告诉模型「用户在浏览器里关了 AI 读取」，
    // 而不是让它以为是页面问题反复重试。
    // ⚠️ 这里不能有任何例外。授权状态只能通过进程内的 setAiRead() 改变，
    // 绝不能开 HTTP 端点：bridge token 会注入 agent 子进程
    //（buildBrowserBridgeEnv → AGENT_BROWSER_TOKEN），
    // 一旦授权可走 HTTP，被拦的 agent 就能自己 POST 一下解闸——
    // 控制面只能走进程内调用，token 鉴权的 HTTP 只用于数据面。
    if (!aiReadEnabled) {
      const error = new Error('AI reading of browser content is disabled by the user');
      error.statusCode = 403;
      error.code = 'AI_DISABLED';
      // 明确不可重试：这是用户的开关决定，重试多少次都一样
      error.retryable = false;
      throw error;
    }

    // 只有「打开」与「查状态」在面板未打开时才放行；其余操作一律 409。
    // 否则 ensureView 会悄悄建一个空视图，模型拿到的是「空页面」而不是
    // 「你还没打开浏览器」这种可修正的提示。
    if (!ALLOWED_WHEN_CLOSED.has(pathname) && typeof panel.isOpen === 'function' && !panel.isOpen()) {
      const error = new Error('browser panel is not open; call browser_open first');
      error.statusCode = 409;
      error.code = 'browser-not-open';
      throw error;
    }

    if (SIMPLE_ACTIONS[pathname]) {
      return panel[SIMPLE_ACTIONS[pathname]]();
    }

    switch (pathname) {
      case '/open':
        // 自动展开（工具层自愈时带 revealOnly）受用户偏好约束；显式 browser_open 不受影响
        if (body.revealOnly === true && !autoRevealEnabled) {
          const error = new Error('AI auto-reveal of the browser panel is disabled by the user');
          error.statusCode = 403;
          error.code = 'AUTO_REVEAL_DISABLED';
          // 用户的开关决定，重试多少次都一样
          error.retryable = false;
          throw error;
        }
        return panel.open(body.url);
      // 标签管理：open 新标签 / 关闭指定标签 / 切换到指定标签
      case '/tabs/open':
        return panel.openTab(body.url);
      case '/tabs/close':
        return panel.closeTab(body.tabId);
      case '/tabs/activate':
        return panel.activateTab(body.tabId);
      case '/navigate':
        return panel.navigate(body.url);
      case '/snapshot':
        // 分页/视口过滤需要带参 —— 从 SIMPLE_ACTIONS（无参）里挪出来单独处理
        return panel.snapshot({ limit: body.limit, offset: body.offset, viewportOnly: body.viewportOnly });
      case '/read':
        // 只做「采集」不做「检索」：query 属于业务策略，放工具层（可单测、可调参）
        return panel.readPageBlocks({ maxBlocks: body.maxBlocks, maxChars: body.maxChars });
      case '/click':
        return panel.click({ selector: body.selector, text: body.text, nth: body.nth });
      case '/type':
        return panel.type({ selector: body.selector, text: body.text, submit: body.submit });
      case '/scroll':
        return panel.scroll(body.dy);
      case '/wait':
        return panel.waitFor(body.selector, body.timeoutMs);
      case '/evaluate':
        return panel.evaluate(body.script, { timeoutMs: body.timeoutMs });
      case '/hover':
        return panel.hover({ selector: body.selector, text: body.text, nth: body.nth });
      case '/press':
        return panel.pressKey({ key: body.key, selector: body.selector });
      case '/select':
        return panel.selectOption({
          selector: body.selector,
          value: body.value,
          values: body.values,
          text: body.text,
          nth: body.nth,
        });
      case '/console':
        return panel.getConsoleMessages({ limit: body.limit, level: body.level, clear: body.clear });
      case '/network':
        return panel.getNetworkRequests({ limit: body.limit, filter: body.filter, clear: body.clear });
      case '/screenshot':
        // GET（无 body）等价于视口截图，保持与旧调用兼容
        return panel.screenshot({ fullPage: body.fullPage, selector: body.selector });
      case '/dialogs':
        return panel.getDialogs({ limit: body.limit, clear: body.clear });
      case '/dialog-policy':
        return panel.setDialogPolicy({ accept: body.accept, promptText: body.promptText });
      case '/bounds':
        return panel.setBounds(
          { x: body.x, y: body.y, width: body.width, height: body.height, visible: body.visible },
          body.container,
        );
      default: {
        const error = new Error(`unknown browser bridge endpoint: ${pathname}`);
        error.statusCode = 404;
        error.code = 'not-found';
        throw error;
      }
    }
  }

  async function handle(req, res) {
    let pathname = '';
    try {
      pathname = new URL(req.url || '/', `http://${host}`).pathname;
    } catch {
      sendJson(res, 400, { ok: false, error: { code: 'bad-url', message: 'invalid request url' } });
      return;
    }

    if (pathname === '/health') {
      // 健康检查也要求 token：避免本机端口扫描直接确认「这里有个浏览器」
      if (!timingSafeEqual(extractToken(req), token)) {
        sendJson(res, 401, { ok: false, error: { code: 'unauthorized', message: 'invalid bridge token' } });
        return;
      }
      // 不暴露 aiReadEnabled：健康检查只告知「通道可用」，
      // 把授权状态告诉持有 token 的调用方，等于给它一个探测开关的探针。
      sendJson(res, 200, { ok: true, data: { ready: true } });
      return;
    }

    if (!timingSafeEqual(extractToken(req), token)) {
      sendJson(res, 401, { ok: false, error: { code: 'unauthorized', message: 'invalid bridge token' } });
      return;
    }

    const method = String(req.method || 'GET').toUpperCase();
    const bodyAllowed = method === 'POST' || method === 'PUT' || method === 'PATCH';
    let body = {};
    if (bodyAllowed) {
      try {
        body = await readBody(req);
      } catch (error) {
        sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-body', message: error instanceof Error ? error.message : String(error) },
        });
        return;
      }
    }

    try {
      const data = await dispatch(pathname, body);
      sendJson(res, 200, { ok: true, data: data ?? null });
    } catch (error) {
      const statusCode = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      const code = typeof error?.code === 'string' ? error.code : 'bridge-error';
      const message = error instanceof Error ? error.message : String(error);
      log(`[browser-bridge] ${pathname} failed: ${message}`);
      sendJson(res, statusCode, { ok: false, error: { code, message } });
    }
  }

  function start() {
    if (listening) return listening;
    server = http.createServer((req, res) => {
      // 单请求异常绝不能把桥带崩：桥挂了 agent 的浏览器工具会全线不可用
      void handle(req, res).catch((error) => {
        log(`[browser-bridge] unhandled: ${error instanceof Error ? error.message : String(error)}`);
        if (!res.headersSent) {
          sendJson(res, 500, { ok: false, error: { code: 'bridge-error', message: 'internal error' } });
        }
      });
    });
    server.requestTimeout = REQUEST_TIMEOUT_MS;
    server.headersTimeout = REQUEST_TIMEOUT_MS;

    listening = new Promise((resolve, reject) => {
      server.once('error', (error) => {
        log(`[browser-bridge] listen failed: ${error instanceof Error ? error.message : String(error)}`);
        listening = null;
        reject(error);
      });
      server.listen(0, host, () => {
        const address = server.address();
        port = typeof address === 'object' && address ? address.port : 0;
        log(`[browser-bridge] listening on http://${host}:${port}`);
        resolve({ host, port, url: `http://${host}:${port}`, token });
      });
    });
    return listening;
  }

  async function stop() {
    if (!server) return;
    const current = server;
    server = null;
    listening = null;
    port = 0;
    await new Promise((resolve) => current.close(() => resolve()));
  }

  function getEndpoint() {
    if (!port) return null;
    return { host, port, url: `http://${host}:${port}`, token };
  }

  /**
   * 供主进程的 IPC handler 调用：渲染层把用户偏好推上来时落到闭包变量。
   * HTTP 侧不存在任何授权端点——控制面只能走进程内调用。
   */
  function setAiRead(enabled) {
    aiReadEnabled = enabled === true;
    return { enabled: aiReadEnabled };
  }

  /** 供主进程的 IPC handler 调用：渲染层切换「允许 AI 自动展开」时落到闭包变量 */
  function setAutoReveal(enabled) {
    autoRevealEnabled = enabled !== false;
    return { enabled: autoRevealEnabled };
  }

  return { start, stop, getEndpoint, handle, token, setAiRead, setAutoReveal };
}

/** Default env-var prefix; a host that runs two isolated bridges passes its own prefix. */
const DEFAULT_ENV_PREFIX = 'AGENT_BROWSER';

/**
 * Env vars that tell an agent process how to reach the bridge.
 * Returns {} when the bridge never started, so the host registers no browser tools at all.
 */
function buildBrowserBridgeEnv(endpoint, prefix = DEFAULT_ENV_PREFIX) {
  if (!endpoint || !endpoint.url || !endpoint.token) return {};
  return {
    [`${prefix}_ENABLED`]: '1',
    [`${prefix}_BRIDGE`]: endpoint.url,
    [`${prefix}_TOKEN`]: endpoint.token,
  };
}

module.exports = {
  DEFAULT_HOST,
  DEFAULT_ENV_PREFIX,
  MAX_BODY_BYTES,
  createBrowserBridge,
  buildBrowserBridgeEnv,
};
