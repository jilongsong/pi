'use strict';

/**
 * 内置浏览器内核（主进程侧）—— 多标签。
 *
 * 目标：宿主桌面应用里有一个**真浏览器**（标签条 + 地址栏 + 页面），而不是一块预览区。
 * 每个标签是一个独立 WebContentsView（等价 Chrome 的一个 tab，cookie/登录态共享同一分区），
 * 只有「激活标签」拿到真实 bounds，其余收敛成 0 尺寸让位 —— 这是多视图叠放的关键。
 *
 * 与 iframe 的区别（为什么不那么做）：
 *   - iframe 受目标站点 X-Frame-Options / CSP frame-ancestors 限制，多数业务站点直接白屏；
 *   - WebContentsView 是独立 webContents，等价真实浏览器标签页，并且能提供
 *     capturePage / executeJavaScript / 导航历史 / favicon 等 iframe 拿不到的能力。
 *
 * 边界（本模块只做「标签 + 操作原语」）：
 *   - 不碰 HTTP、不碰 IPC：由 browser-bridge.cjs（agent 侧）与宿主主进程（UI 侧）各自接线；
 *   - 不决定浏览器窗口的位置：bounds 由渲染进程按占位元素实测后上报（见 setBounds）；
 *   - 不渲染标签条 / 地址栏：那是渲染进程的 Chrome 式 UI。
 *
 * 安全取向：
 *   - 视图沙箱化（sandbox + contextIsolation + 无 node），与主窗口隔离；
 *   - 导航分两道口子：**直连导航**（地址栏输入 / agent 明确要求打开）额外放行本地文件路径——
 *     产物 HTML 就躺在 outputs 目录，把它贴进地址栏是正当需求；**页面自己发起的跳转**只放行
 *     http(s) / about:blank，file: / javascript: 一律拒绝，远程页面因此拿不到读本地文件的通道；
 *   - evaluate 只允许字符串脚本，长度设上限（视图本身也没有 node 能力）。
 */

const { createBrowserChannels } = require('./channels.cjs');

/** Default channel names; hosts that need their own namespace pass a prefix to createBrowserChannels(). */
const DEFAULT_CHANNELS = createBrowserChannels();
const BROWSER_STATE_CHANNEL = DEFAULT_CHANNELS.state;
const BROWSER_SHOW_CHANNEL = DEFAULT_CHANNELS.show;
/**
 * 主进程 → 渲染层的单向命令（如「聚焦地址栏」）。
 *
 * 为什么需要：网页（WebContentsView）有自己的焦点，网页里按 Ctrl+L 时
 * 渲染层的 window keydown 根本收不到，只能由主进程的 before-input-event
 * 接住、再把「把焦点交给地址栏」这件事告诉渲染层。
 */
const BROWSER_COMMAND_CHANNEL = DEFAULT_CHANNELS.command;

/**
 * 默认首页：交给渲染层的 NewTabPage 画（Logo + 搜索框 + 快捷入口）。
 *
 * 用 about:blank 而不是空串：normalizeUrl 只放行它，且渲染层正是按
 * `url === 'about:blank'` 判定「显示新标签页」，主进程也不会给空白页上报 bounds
 * （视图收敛 0 尺寸），DOM 那块才露得出来。
 */
const DEFAULT_HOME_URL = 'about:blank';
const DEFAULT_PARTITION = 'persist:agent-browser';

/** 正文回传给模型时的截断上限：超长正文既烧 token 也没用，模型只需要「看得懂」 */
const MAX_TEXT_LENGTH = 12_000;
/** snapshot 返回的可交互元素上限，避免大列表页把上下文撑爆 */
const MAX_SNAPSHOT_ELEMENTS = 120;
/** snapshot 单次元素上限的硬上界：模型可以调大，但不能把上下文彻底撑爆 */
const MAX_SNAPSHOT_ELEMENTS_LIMIT = 300;
/** click 回传候选片段的条数上限：够模型消歧即可，多了也是负担 */
const MAX_CLICK_CANDIDATES = 8;
/** 点击后等待页面反应的静置时间（同步导航/弹层/列表刷新大多在这个量级内落地） */
const CLICK_SETTLE_MS = 300;
/** evaluate 允许的最大脚本长度 */
const MAX_SCRIPT_LENGTH = 20_000;
/** 截图最长边像素上限（超大页面按比例缩放，控制内存与返回体大小） */
const MAX_SCREENSHOT_EDGE = 1_600;
/**
 * 「冻结快照」的最长边：弹窗/下拉打开期间用它顶住画面，目标是「看起来没变化」，
 * 不需要高清 —— 压在 1280 以内避免 base64 过大拖慢 IPC。
 */
const MAX_FREEZE_EDGE = 1_280;
/** 标签数量上限：防止 agent 无限开标签把内存吃满 */
const MAX_TABS = 12;
/** 控制台日志环形缓冲上限：够定位问题即可，超出丢最旧的 */
const MAX_CONSOLE_ENTRIES = 200;
/** 网络请求环形缓冲上限（按标签分组） */
const MAX_NETWORK_ENTRIES = 200;
/** 被拦截的对话框记录上限 */
const MAX_DIALOG_ENTRIES = 50;
/** 整页截图的高度上限：再高既没阅读意义，又会把 base64 撑到几十 MB */
const MAX_FULLPAGE_HEIGHT = 6_000;
/** 对话框记录通过 console 回传时的前缀（panel 在 console 监听里识别并单独处理） */
const DIALOG_MARKER = '__SIME_DIALOG__';
/** 单条 console 文本长度上限：堆栈/长 JSON 只留开头 */
const MAX_CONSOLE_MESSAGE_LENGTH = 1_000;
/** evaluate 结果序列化后的长度上限 */
const MAX_EVALUATE_RESULT_LENGTH = 20_000;
/** evaluate 默认超时：页面里写死循环时不该把工具调用一起挂住 */
const EVALUATE_TIMEOUT_MS = 15_000;
/** 切块读取的超时：比 evaluate 宽一点（要遍历整个 DOM），但不能无限等 */
const READ_BLOCKS_TIMEOUT_MS = 20_000;
/** hover 前先偏移移动这么多像素，确保 mousemove/mouseenter 被真正触发 */
const HOVER_JITTER_PX = 1;
/** 悬停/按键后等待页面反应的静置时间 */
const ACTION_SETTLE_MS = 120;

/** 导航白名单（页面自己发起的跳转）：只放行浏览器能正常渲染的远程页面 */
function isSafeUrl(rawUrl) {
  const value = String(rawUrl ?? '').trim();
  if (!value) return false;
  if (value === 'about:blank') return true;
  return /^https?:\/\//i.test(value);
}

/** 逐段编码路径：分隔符与盘符冒号保留，空格 / 中文 / # ? 按段转义 */
function encodePathSegments(path) {
  return String(path)
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/**
 * 「用户腔」本地绝对路径 → file:// URL；不是本地路径返回 null。
 *
 * 与渲染层 toLocalFileUrl 同规则，这里是**第二道保险**：agent 的 browser_navigate 直接收
 * 模型给的地址（可能是 `E:\dir\a.html`），不经过地址栏解析。
 *
 * POSIX 路径限定在系统目录根上，避免把 "/help" 之类的字符串当成本地文件。
 */
function toLocalFileUrl(input) {
  const raw = String(input ?? '')
    .trim()
    .replace(/\\/g, '/');
  if (!raw) return null;
  // UNC 的 host 必须是不带点的机器名：`//example.com/a` 更像 protocol-relative 地址，交给 https 处理
  if (raw.startsWith('//')) {
    const [host, ...segments] = raw.slice(2).split('/').filter((segment) => segment);
    if (!host || !/^[^\s/?#.]+$/.test(host) || !segments.length) return null;
    return `file://${host}/${encodePathSegments(segments.join('/'))}`;
  }
  // 用户偶尔会输入 E://dir 这类重复斜杠，先抹平（UNC 的双斜杠已在上面单独处理）
  const value = raw.replace(/\/{2,}/g, '/');
  if (/^[a-zA-Z]:\//.test(value)) {
    return `file:///${value.slice(0, 2)}/${encodePathSegments(value.slice(3))}`;
  }
  if (/^\/(?:Users|home|tmp|var|opt|mnt|Volumes|private|usr|etc|srv|root)\//i.test(value)) {
    return `file://${encodePathSegments(value)}`;
  }
  return null;
}

/** file: URL 是否指向具体本地路径（file:// 根或空路径不算） */
function isLocalFileUrl(rawUrl) {
  const value = String(rawUrl ?? '').trim();
  if (!/^file:\/\//i.test(value)) return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'file:') return false;
    // pathname 形如 /E:/dir/a.html 或 /Users/me/a.html，只有斜杠说明指向根，不算具体文件
    const path = decodeURIComponent(parsed.pathname || '').replace(/^\/+/, '');
    return path.length > 0;
  } catch (error) {
    return false;
  }
}

/**
 * 直连导航白名单（地址栏 / agent 主动打开）：在 isSafeUrl 之上额外放行本地文件。
 * 页面内导航仍按 isSafeUrl 判定，见 createTab 里的 will-navigate。
 */
function isDirectNavigationUrl(rawUrl) {
  const value = String(rawUrl ?? '').trim();
  if (!value) return false;
  return isSafeUrl(value) || isLocalFileUrl(value);
}

/** 端口是否合法（1-65535）：把「host:8080」与「搜索词：备注」区分开 */
function isValidPort(raw) {
  if (!/^\d{1,5}$/.test(raw)) return false;
  const port = Number(raw);
  return port >= 1 && port <= 65535;
}

/** 裸 IPv6 字面量（::1、fe80::1）：必须带 `::` 或两个以上冒号，避免把 abc:80 误判 */
function isIpv6Literal(host) {
  if (!/^[0-9a-f:.]+$/i.test(host) || !host.includes(':')) return false;
  return host.includes('::') || (host.match(/:/g) || []).length >= 2;
}

/**
 * 无协议输入是否该补 http:// 而不是 https://。
 *
 * 本机 / 内网 / 显式端口（127.0.0.1、localhost:3003、dev-box:3000、example.com:8080）
 * 几乎都是 http 服务，补 https 只会撞证书错误。与渲染层 resolveOmniboxInput 同口径：
 * `127.0.0.1` 末段只有一位、`localhost:3003` 不带点，都不该被当 https 域名。
 * 只有带点且无端口的输入（example.com）仍走 https。
 */
function prefersHttpScheme(value) {
  const pathIndex = value.search(/[/?#]/);
  const authority = pathIndex === -1 ? value : value.slice(0, pathIndex);
  // 裸 IPv6（::1、fe80::1）多是本机 / 链路本地，与 IPv4 同待遇走 http
  if (isIpv6Literal(authority)) return true;
  let host = authority;
  let port = null;
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']');
    if (end === -1) return false;
    host = authority.slice(1, end);
    const tail = authority.slice(end + 1);
    if (tail) {
      if (!tail.startsWith(':') || !isValidPort(tail.slice(1))) return false;
      port = Number(tail.slice(1));
    }
  } else {
    const colon = authority.lastIndexOf(':');
    if (colon !== -1) {
      if (!isValidPort(authority.slice(colon + 1))) return false;
      host = authority.slice(0, colon);
      port = Number(authority.slice(colon + 1));
    }
  }
  if (port === 443) return false; // 443 只能是 https，补 http 必失败
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)) return true; // IPv4
  if (isIpv6Literal(host)) return true;
  if (/^localhost$/i.test(host)) return true;
  // 内网域名后缀：`.local` 是 mDNS 标准，其余见于家用/小企业网关与自建 DNS
  if (/\.(?:local|lan|home|internal)$/i.test(host)) return true;
  // 显式端口（域名 / 单段主机名 / IDN）：自建服务几乎都是 http。
  // 这里刻意不用 ASCII-only：渲染层 DOMAIN_HOST 允许中文域名，两边必须同口径。
  return port !== null && /^[^\s/]+$/.test(host);
}

/**
 * 裸 IPv6（::1、fe80::1）在 URL 里必须带方括号，否则 `new URL` 解析失败。
 * 已带方括号（[::1]:3003）或不是 IPv6 时返回 null。
 */
function bracketBareIpv6(value) {
  const pathIndex = value.search(/[/?#]/);
  const authority = pathIndex === -1 ? value : value.slice(0, pathIndex);
  if (!isIpv6Literal(authority)) return null;
  return `[${authority}]${pathIndex === -1 ? '' : value.slice(pathIndex)}`;
}

/**
 * 把模型/用户给的地址归一化成可导航 URL。
 *
 * 模型经常只给 "example.com" 或 "www.example.com/a" —— 这类输入补 https:// 后可直接用；
 * 本机 / 内网 / 带端口的输入补 http://（见 prefersHttpScheme）；
 * 明显不是地址的输入（空串、纯空白）返回 null，交给调用方决定兜底。
 *
 * options.allowFile：直连导航场景置 true，额外接受本地绝对路径
 * （E:/a.html、\\nas\share\a.html、file:///…）。默认 false —— 页面内导航与
 * window.open 仍走严格白名单。
 */
function normalizeUrl(input, options = {}) {
  const allowFile = Boolean(options && options.allowFile);
  const value = String(input ?? '').trim();
  if (!value) return null;
  if (value === 'about:blank') return value;
  // 本地路径必须在补 https:// 之前处理：否则 E:/a.html 会被当成 https://E:/a.html
  const localFile = toLocalFileUrl(value);
  if (localFile) {
    // 严格模式（页面内跳转 / window.open）明确拒绝本地文件，而不是把它伪造成 https 地址
    return allowFile ? localFile : null;
  }
  // 单个斜杠开头：既不是 protocol-relative，也不在可信本地路径名单里 —— 不猜，交给调用方兜底
  // （否则 "/help" 会被拼成 https:///help 这种畸形地址）
  if (value.startsWith('/') && !value.startsWith('//')) return null;
  // 裸 IPv6 先补方括号（`::1` → `[::1]`），否则 new URL 会把多余冒号当端口
  const target = bracketBareIpv6(value) || value;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(target)
    ? target
    : target.startsWith('//')
      ? `https:${target}` // protocol-relative：//host/path
      : `${prefersHttpScheme(value) ? 'http' : 'https'}://${target}`;
  const allowed = allowFile ? isDirectNavigationUrl(withScheme) : isSafeUrl(withScheme);
  if (!allowed) return null;
  try {
    // 仅做合法性校验（抛错即非法），保留原始 URL 结构不做重写
    // eslint-disable-next-line no-new
    new URL(withScheme);
  } catch {
    return null;
  }
  return withScheme;
}

/** 把任意输入收敛成非负整数（WebContentsView.setBounds 只接受整数） */
function toInt(value, fallback = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.round(num));
}

/**
 * 收敛浏览器内容区矩形。
 *
 * 渲染进程上报的坐标是相对窗口内容区的 CSS 像素，这里只做「不许负数、不许超出窗口」的兜底，
 * 不做 DPI 换算 —— Electron 的 setBounds 用的就是 DIP，与 CSS 像素同尺度。
 */
function clampBounds(rect, container) {
  const source = rect && typeof rect === 'object' ? rect : {};
  const box = container && typeof container === 'object' ? container : {};
  const maxWidth = toInt(box.width, 0);
  const maxHeight = toInt(box.height, 0);

  let x = toInt(source.x, 0);
  let y = toInt(source.y, 0);
  let width = toInt(source.width, 0);
  let height = toInt(source.height, 0);

  if (maxWidth > 0) {
    x = Math.min(x, maxWidth);
    width = Math.min(width, Math.max(0, maxWidth - x));
  }
  if (maxHeight > 0) {
    y = Math.min(y, maxHeight);
    height = Math.min(height, Math.max(0, maxHeight - y));
  }

  const visible = Boolean(source.visible) && width > 0 && height > 0;
  return { x, y, width: visible ? width : 0, height: visible ? height : 0, visible };
}

/** 正文截断：保留头尾，中间省略 —— 有些页面关键信息在页脚（备案号、版本号） */
function truncateText(text, max = MAX_TEXT_LENGTH) {
  const value = typeof text === 'string' ? text : String(text ?? '');
  if (value.length <= max) return value;
  const head = Math.max(0, Math.floor(max * 0.8));
  const tail = Math.max(0, max - head);
  return `${value.slice(0, head)}\n\n…（已截断 ${value.length - max} 字）…\n\n${value.slice(-tail)}`;
}

/** 把用户给的 dy 收敛成有限数字：模型偶尔会给 "500" 字符串或 null */
function toFiniteNumber(value, fallback = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return num;
}

/**
 * 归一化 snapshot 参数。
 *
 * 兼容旧调用 `buildSnapshotScript(30)`（传数字 = limit），同时支持分页与视口过滤：
 *   - limit：本次返回多少个（硬上界 MAX_SNAPSHOT_ELEMENTS_LIMIT，防止模型把上下文撑爆）
 *   - offset：从第几个开始（配合 truncated/nextOffset 翻页）
 *   - viewportOnly：只返回当前视口内的元素（长页面找按钮时省 token）
 */
function normalizeSnapshotOptions(input = MAX_SNAPSHOT_ELEMENTS) {
  const raw = typeof input === 'number' ? { limit: input } : input && typeof input === 'object' ? input : {};
  const limit = Math.min(
    Math.max(Math.floor(Number(raw.limit) || MAX_SNAPSHOT_ELEMENTS), 1),
    MAX_SNAPSHOT_ELEMENTS_LIMIT,
  );
  const offset = Math.max(Math.floor(Number(raw.offset) || 0), 0);
  return { limit, offset, viewportOnly: Boolean(raw.viewportOnly) };
}

/**
 * snapshot 注入脚本。
 *
 * 目标不是「精确的 DOM」，而是给模型一份**可操作的地图**：
 *   序号 + 标签 + 可见文案 + 选择器。选择器由页面内 CSS 路径算法生成，
 *   模型可以直接把它交给 browser_click / browser_type。
 */
function buildSnapshotScript(options = MAX_SNAPSHOT_ELEMENTS) {
  const { limit, offset, viewportOnly } = normalizeSnapshotOptions(options);
  // 收集上限：要比 offset+limit 多收一点没有意义（翻页靠 offset），多收只会变慢
  const cap = offset + limit;
  return `
(() => {
  const limit = ${limit};
  const offset = ${offset};
  const viewportOnly = ${viewportOnly ? 'true' : 'false'};
  const cap = ${cap};
  const visible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    // iframe 内元素必须用**自己 document 的 window** 取样式：主窗口的 getComputedStyle 跳文档会报错
    const view = (el.ownerDocument && el.ownerDocument.defaultView) || window;
    let style = null;
    try { style = view.getComputedStyle(el); } catch (err) { style = null; }
    if (!style) return true;
    if (style.visibility === 'hidden' || style.display === 'none') return false;
    if (viewportOnly) {
      const innerHeight = window.innerHeight || 0;
      const innerWidth = window.innerWidth || 0;
      return rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
    }
    return rect.bottom >= 0 && rect.top <= (window.innerHeight || 0) + 200;
  };
  const cssPath = (el) => {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) return '#' + CSS.escape(el.id);
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 6) {
      if (node.id) {
        parts.unshift('#' + CSS.escape(node.id));
        break;
      }
      let sel = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (parent) {
        const sameTag = Array.prototype.filter.call(parent.children, (c) => c.tagName === node.tagName);
        if (sameTag.length > 1) sel += ':nth-of-type(' + (sameTag.indexOf(node) + 1) + ')';
      }
      parts.unshift(sel);
      node = parent;
    }
    return parts.join(' > ');
  };
  const textOf = (el) => {
    const raw = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.innerText || el.value || '';
    return String(raw).replace(/\\s+/g, ' ').trim().slice(0, 120);
  };
  const ownText = (el) => {
    let out = '';
    const children = el && el.childNodes ? el.childNodes : [];
    for (const child of children) if (child.nodeType === 3) out += child.nodeValue;
    return String(out).replace(/\\s+/g, ' ').trim();
  };
  const interactive = 'a[href], button, input:not([type=hidden]), textarea, select, [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [contenteditable=true]';
  const chosen = [];
  const seen = new Set();
  // 每条带上 frame 前缀（形如 iframe#main >>> ）：模型把它拼上 selector 就能在 iframe 里定位
  const add = (el, framePrefix) => {
    if (!el || chosen.length >= cap || seen.has(el)) return;
    seen.add(el);
    chosen.push({ el, framePrefix: framePrefix || '' });
  };
  // 第一轮：语义上的交互元素（链接 / 按钮 / 表单控件）
  for (const el of Array.prototype.slice.call(document.querySelectorAll(interactive))) {
    if (chosen.length >= cap) break;
    if (visible(el)) add(el, '');
  }
  // 第二轮：非语义但可点的元素 —— cursor:pointer 且自带短文案的块（SPA 标签页、自定义按钮、卡片）。
  // 不做这轮的话，裸 <span class="tab-item">英雄联盟</span> 根本进不了清单，模型只能猜选择器。
  // 预算：最多扫 4000 个候选元素 / 300ms，避免巨型页面把 snapshot 拖慢。
  if (chosen.length < cap) {
    const deadline = Date.now() + 300;
    let scanned = 0;
    for (const el of Array.prototype.slice.call(document.querySelectorAll('body *'))) {
      if (chosen.length >= cap || scanned >= 4000 || Date.now() > deadline) break;
      if (seen.has(el)) continue;
      const own = ownText(el);
      if (!own || own.length > 40) continue;
      if (!visible(el)) continue;
      scanned += 1;
      let style = null;
      try { style = window.getComputedStyle(el); } catch (err) { continue; }
      if (!style || style.cursor !== 'pointer') continue;
      add(el, '');
    }
  }

  // 第三轮：同源 iframe 内部（只下探一层）。
  // 后台系统（旧版 OA/ERP、支付后台）常把子页面整个放进 iframe，不扫这一轮
  // 模型在 snapshot 里看不到任何可点元素，只能靠猜。
  const frames = Array.prototype.slice.call(document.querySelectorAll('iframe'));
  const frameStats = { total: frames.length, sameOrigin: 0, crossOrigin: 0 };
  if (chosen.length < cap) {
    for (const frameEl of frames) {
      if (chosen.length >= cap) break;
      const frameDoc = frameEl.contentDocument;
      if (!frameDoc) {
        // contentDocument 为 null = 跨域帧：读不到内容，如实计数让模型知道「这里进不去」
        frameStats.crossOrigin += 1;
        continue;
      }
      frameStats.sameOrigin += 1;
      if (!visible(frameEl)) continue;
      const frameSelector = cssPath(frameEl);
      if (!frameSelector) continue;
      const framePrefix = frameSelector + ' >>> ';
      for (const el of Array.prototype.slice.call(frameDoc.querySelectorAll(interactive))) {
        if (chosen.length >= cap) break;
        if (visible(el)) add(el, framePrefix);
      }
    }
  }
  const page = chosen.slice(offset, offset + limit);
  const elements = page.map((entry, index) => {
    const el = entry.el;
    const selector = entry.framePrefix + cssPath(el);
    const item = { index: offset + index, tag: el.tagName.toLowerCase(), selector, text: textOf(el) };
    if (entry.framePrefix) item.frame = entry.framePrefix.replace(' >>> ', '');
    if (el.tagName === 'A') item.href = el.href;
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      item.type = (el.getAttribute('type') || el.tagName.toLowerCase()).toLowerCase();
      if (el.name) item.name = el.name;
    }
    return item;
  });
  // chosen 收到 cap 就停了：没装满说明后面没有了；装满了则不确知是否还有 → 保守地报「还有更多」
  const hasMore = chosen.length >= cap;
  return {
    url: location.href,
    title: document.title || '',
    text: document.body ? document.body.innerText : '',
    elements,
    // collected = 本次「已收集」个数（遇到 cap 就停了）。它不等于全页总数：
    // 只要 truncated=true，真实总数就未知，所以别把它当 total 报给模型。
    collected: chosen.length,
    offset,
    limit,
    viewportOnly,
    nextOffset: hasMore ? offset + elements.length : null,
    truncated: hasMore,
    frames: frameStats,
    scroll: { y: Math.round(window.scrollY || 0), height: Math.round(document.body ? document.body.scrollHeight : 0) },
  };
})()
`;

// 页面切块脚本已拆到 ./page-blocks-script.cjs：
// ① 它 ~240 行、内含 5 个嵌套函数，混在面板里既难读也难定位；
// ② 拆出去后不依赖 electron，可直接单测（page-blocks-script.test.cjs）。
const { buildPageBlocksScript } = require('./page-blocks-script.cjs');

}

// ── 文案定位的纯函数 ────────────────────────────────────────
//
// ⚠️ 这几个函数会被 toString() 内联进「注入页面的脚本」里执行，因此必须**自包含**：
//    不引用模块作用域的变量/常量，不依赖 Node API，且本文件不做打包混淆。
//    好处是同一份逻辑既能在页面里跑，也能在 Node 测试里直接单测（不需要 jsdom）。

/** 文案归一化：抹掉零宽字符，把各种空白（含全角空格、不换行空格）压成一个半角空格 */
function normalizeLabel(value) {
  return String(value ?? '')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[\s\u3000\u00a0]+/g, ' ')
    .trim();
}

/** 归一化后再抹掉全部空白：「登 录」与「登录」视为同一个标签 */
function compactLabel(value) {
  return normalizeLabel(value).replace(/\s+/g, '').toLowerCase();
}

/**
 * 文案匹配等级（数字越小越优先），-1 表示不匹配。
 * 0 归一化相等 · 1 去空白相等 · 2 前缀 · 3 包含 · 4 去空白后包含
 */
function textMatchRank(candidate, label) {
  const norm = normalizeLabel(candidate).toLowerCase();
  const target = normalizeLabel(label).toLowerCase();
  if (!norm || !target) return -1;
  if (norm === target) return 0;
  const flatNorm = compactLabel(norm);
  const flatTarget = compactLabel(target);
  if (flatNorm === flatTarget) return 1;
  if (norm.startsWith(target)) return 2;
  if (norm.includes(target)) return 3;
  if (flatTarget && flatNorm.includes(flatTarget)) return 4;
  return -1;
}

/**
 * 从候选里挑出要点的元素。
 *
 * 排序：匹配置信度 → 更深（更内层）→ 面积更小 → 文档顺序。
 * 「更深更小」是为了点真正的控件而不是包住整块的容器 —— 点击事件本来就会冒泡到父级处理器，
 * 所以点叶子既准确又不丢行为。
 *
 * @param {Array<{rank:number, depth?:number, area?:number, order?:number}>} candidates
 * @param {number} nth 第几个匹配（1 起）；越界时 picked 为 null，由调用方给出 nth-out-of-range
 * @returns {{ picked: object|null, count: number, ranked: Array<object> }
 *   count = 匹配总数（用于告诉模型「有几个候选」）；
 *   ranked = **排序后**的完整候选列表 —— 调用方据此回传「另外几个长什么样」，模型才能自己消歧。
 */
function pickTextCandidate(candidates, nth) {
  const matches = (Array.isArray(candidates) ? candidates : []).filter(
    (item) => item && Number.isFinite(item.rank) && item.rank >= 0,
  );
  if (!matches.length) return { picked: null, count: 0, ranked: [] };
  matches.sort(
    (a, b) =>
      a.rank - b.rank ||
      (b.depth || 0) - (a.depth || 0) ||
      (a.area || 0) - (b.area || 0) ||
      (a.order || 0) - (b.order || 0),
  );
  const position = Number.isFinite(nth) && nth >= 1 ? Math.floor(nth) - 1 : 0;
  return { picked: matches[position] || null, count: matches.length, ranked: matches };
}

/**
 * 点击脚本：支持「选择器」与「可见文案」两种定位，两者都支持 nth 指定第 n 个匹配。
 *
 * 与旧实现的差别（真实踩过的坑）：
 *   - 文案不再只在 a/button/[role=button]/input/label 里找 —— SPA 的标签页/自定义按钮
 *     常常是裸 <span>/<div>（如 B站赛事中心的 .tab-item），限定候选集必然 text-not-found；
 *   - 改为扫描全部元素，但只看元素**自身的直接文本节点**，天然落在叶子控件上，不会误点整块容器；
 *   - 同类元素（8 个 tab）改用 nth 定位，不再「只能命中第一个」。
 */
function buildClickScript({ selector, text, nth } = {}) {
  const rawSelector = typeof selector === 'string' && selector.trim() ? selector.trim() : '';
  const parsed = splitFrameSelector(rawSelector);
  const sel = parsed.target;
  const label = typeof text === 'string' ? text.trim() : '';
  const targetNth = Number.isFinite(Number(nth)) && Number(nth) >= 1 ? Math.floor(Number(nth)) : 1;
  return `
(() => {
  const framePath = ${JSON.stringify(parsed.framePath)};
  ${frameOrigin.toString()}
  const origin = framePath.length ? frameOrigin(framePath) : null;
  if (framePath.length && !origin) {
    return {
      ok: false,
      reason: 'frame-not-enterable',
      framePath,
      hint: '该 iframe 跨域或尚未加载，无法读取其内容；跨域帧里的元素无法操作',
    };
  }
  const root = origin ? origin.doc : document;
  const sel = ${JSON.stringify(sel)};
  const label = ${JSON.stringify(label)};
  const nth = ${targetNth};
  ${normalizeLabel.toString()}
  ${compactLabel.toString()}
  ${textMatchRank.toString()}
  ${pickTextCandidate.toString()}
  const ownText = (node) => {
    let out = '';
    const children = node && node.childNodes ? node.childNodes : [];
    for (const child of children) if (child.nodeType === 3) out += child.nodeValue;
    return String(out).replace(/\\s+/g, ' ').trim();
  };
  const isVisible = (node) => {
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(node);
    if (!style) return true;
    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
  };
  const depthOf = (node) => {
    let depth = 0;
    let cur = node;
    while (cur && cur.parentElement) { depth += 1; cur = cur.parentElement; }
    return depth;
  };
  const escapeId = (value) => {
    try {
      return typeof CSS !== 'undefined' && CSS && typeof CSS.escape === 'function' ? CSS.escape(value) : String(value);
    } catch (err) { return String(value); }
  };
  // 给候选生成选择器：模型拿到片段后可直接用 selector 精确复点，不必再猜 nth。
  // 全程 try/catch —— 这段只为「可读性」服务，任何异常都不该让点击本身失败。
  const cssPath = (node) => {
    try {
      if (!node || node.nodeType !== 1) return '';
      if (node.id) return '#' + escapeId(node.id);
      const parts = [];
      let cur = node;
      while (cur && cur.nodeType === 1 && parts.length < 5) {
        if (cur.id) { parts.unshift('#' + escapeId(cur.id)); break; }
        let part = String(cur.tagName || '').toLowerCase();
        const parent = cur.parentElement;
        const siblings = parent && parent.childNodes
          ? Array.prototype.filter.call(parent.childNodes, (c) => c && c.nodeType === 1 && c.tagName === cur.tagName)
          : [];
        if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(cur) + 1) + ')';
        parts.unshift(part);
        cur = parent;
      }
      return parts.join(' > ');
    } catch (err) { return ''; }
  };
  const brief = (node, index) => ({
    n: index + 1,
    tag: String(node.tagName || '').toLowerCase(),
    text: String(node.innerText || node.value || node.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 60),
    selector: cssPath(node),
  });
  const MAX_BRIEFS = ${MAX_CLICK_CANDIDATES};
  const briefsOf = (list) => list.slice(0, MAX_BRIEFS).map(brief);
  let el = null;
  let matched = 0;
  let candidates = [];
  if (sel) {
    const list = Array.prototype.slice.call(root.querySelectorAll(sel));
    matched = list.length;
    if (!list.length) return { ok: false, reason: 'selector-not-found', count: 0 };
    candidates = briefsOf(list);
    el = list[nth - 1] || null;
    if (!el) return { ok: false, reason: 'nth-out-of-range', count: matched, candidates };
  } else if (label) {
    const bodyRoot = root.body || root.documentElement;
    const scope = bodyRoot ? Array.prototype.slice.call(bodyRoot.querySelectorAll('*')) : [];
    const seen = new Set();
    const found = [];
    const consider = (node, raw) => {
      if (!node || seen.has(node)) return;
      const rank = textMatchRank(raw, label);
      if (rank < 0) return;
      if (!isVisible(node)) return;
      seen.add(node);
      const rect = node.getBoundingClientRect();
      found.push({ node, rank, depth: depthOf(node), area: rect.width * rect.height, order: found.length });
    };
    for (const node of scope) consider(node, ownText(node));
    // 无直接文本但有 aria-label / title / value 的控件（图标按钮、输入框、select）
    const labelled = 'a[href], button, [role], input, textarea, select, label, [aria-label], [title], [alt]';
    for (const node of Array.prototype.slice.call(bodyRoot ? bodyRoot.querySelectorAll(labelled) : [])) {
      consider(
        node,
        node.getAttribute('aria-label') ||
          node.getAttribute('title') ||
          node.getAttribute('alt') ||
          node.value ||
          node.getAttribute('placeholder') ||
          '',
      );
    }
    const picked = pickTextCandidate(found, nth);
    matched = picked.count;
    if (!matched) return { ok: false, reason: 'text-not-found', count: 0 };
    candidates = briefsOf(picked.ranked.map((item) => item.node));
    if (!picked.picked) return { ok: false, reason: 'nth-out-of-range', count: matched, candidates };
    el = picked.picked.node;
  }
  if (!el) return { ok: false, reason: 'selector-not-found', count: 0 };
  try { el.scrollIntoView({ block: 'center', inline: 'center' }); } catch (err) {}
  if (typeof el.click === 'function') el.click();
  else el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  const text = String(el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 120);
  const result = { ok: true, tag: el.tagName.toLowerCase(), text };
  if (matched > 1) {
    result.matched = matched;
    result.nth = nth;
    // 同名元素不止一个时，把「另外几个长什么样」一并带回去：
    // 模型据此能判断该用 nth 还是直接用 selector，而不是盲试。
    if (candidates.length) result.candidates = candidates;
  }
  return result;
})()
`;
}

/**
 * 输入脚本：写 React/Vue 受控组件必须走原生 value setter + input/change 事件，
 * 直接赋 el.value 在这些框架里不会触发 onChange，模型会「输入了但页面没反应」。
 */
function buildTypeScript({ selector, text, submit } = {}) {
  const rawSelector = typeof selector === 'string' && selector.trim() ? selector.trim() : '';
  const parsed = splitFrameSelector(rawSelector);
  const sel = parsed.target;
  const value = typeof text === 'string' ? text : String(text ?? '');
  const shouldSubmit = Boolean(submit);
  return `
(() => {
  const framePath = ${JSON.stringify(parsed.framePath)};
  ${frameOrigin.toString()}
  const origin = framePath.length ? frameOrigin(framePath) : null;
  if (framePath.length && !origin) {
    return {
      ok: false,
      reason: 'frame-not-enterable',
      framePath,
      hint: '该 iframe 跨域或尚未加载，无法读取其内容；跨域帧里的元素无法操作',
    };
  }
  const root = origin ? origin.doc : document;
  const el = root.querySelector(${JSON.stringify(sel)});
  if (!el) return { ok: false, reason: 'selector-not-found' };
  el.scrollIntoView({ block: 'center' });
  el.focus();
  const proto = el instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value');
  if (setter && setter.set) setter.set.call(el, ${JSON.stringify(value)});
  else el.value = ${JSON.stringify(value)};
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  if (${shouldSubmit}) {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    const form = el.closest('form');
    if (form && typeof form.requestSubmit === 'function') form.requestSubmit();
    else el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
  }
  return { ok: true, value: el.value };
})()
`;
}

/** 滚动脚本：dy 为正向下，返回滚动后的位置，便于模型判断是否到底 */
function buildScrollScript(dy) {
  return `
(() => {
  window.scrollBy({ top: ${Number(dy) || 0}, behavior: 'instant' });
  return { y: Math.round(window.scrollY || 0), height: Math.round(document.body ? document.body.scrollHeight : 0) };
})()
`;
}

/** 等待元素出现：返回布尔，供主进程侧轮询 */
function buildWaitScript(selector) {
  return `Boolean(document.querySelector(${JSON.stringify(String(selector ?? ''))}))`;
}

/**
 * 选择器里的 frame 链语法：`iframe#main >>> button.submit`。
 *
 * 为什么需要：executeJavaScript 只在主 frame 里跑，iframe 里的元素用 document.querySelector
 * 永远找不到。让 selector 自带进入路径，模型从 snapshot 拿到的元素选择器就是这个形状，
 * 可以原样交给 click / type / hover / select，不需要额外参数。
 *
 * 跨域 iframe 的 contentDocument 是 null（浏览器安全边界）：这种情况必须明确报错，
 * 而不是返回「找不到元素」让模型反复换选择器。
 */
function splitFrameSelector(selector) {
  const parts = String(selector ?? '').split('>>>').map((part) => part.trim()).filter(Boolean);
  if (parts.length <= 1) return { framePath: [], target: parts[0] ?? '' };
  const frameTarget = parts.pop();
  return { framePath: parts, target: frameTarget };
}

/**
 * frame 内容坐标 → 主文档 client 坐标的偏移。
 *
 * 两处必须修正，否则 hover / 真实鼠标点击会点到错的地方：
 *   1. 加上每级 iframe 元素自身的位置（getBoundingClientRect）；
 *   2. 减去该 iframe 内部的滚动量（元素 rect 已含 frame 内滚动，主文档看到的是 frame 视口起点）。
 */
function frameOrigin(framePath) {
  let doc = document;
  let x = 0;
  let y = 0;
  for (const frameSelector of framePath) {
    const frameEl = doc.querySelector(frameSelector);
    if (!frameEl) return null;
    const rect = frameEl.getBoundingClientRect();
    const win = frameEl.contentWindow;
    x += rect.left - (win ? win.scrollX || 0 : 0);
    y += rect.top - (win ? win.scrollY || 0 : 0);
    const next = frameEl.contentDocument;
    if (!next) return null;
    doc = next;
  }
  return { x, y, doc };
}

/**
 * 定位脚本：只负责「找到元素 + 报出它在视口里的位置」，不执行任何动作。
 *
 * 为什么单列：hover / 真实鼠标点击需要**真实坐标**——CSS :hover 与 pointer 事件只认真实指针位置，
 * JS 派发的事件改不了样式，所以必须先拿到 rect 才能让主进程发 sendInputEvent。
 * 定位规则与 buildClickScript 完全一致（selector 优先，其次五级文案匹配），
 * 保证模型用同一份 snapshot 信息在两种模式下都命中同一个元素。
 */
function buildLocateTargetScript({ selector, text, nth } = {}) {
  const rawSelector = typeof selector === 'string' && selector.trim() ? selector.trim() : '';
  const parsed = splitFrameSelector(rawSelector);
  const sel = parsed.target;
  const label = typeof text === 'string' ? text.trim() : '';
  const targetNth = Number.isFinite(Number(nth)) && Number(nth) >= 1 ? Math.floor(Number(nth)) : 1;
  return `
(() => {
  const framePath = ${JSON.stringify(parsed.framePath)};
  ${frameOrigin.toString()}
  const frameRoot = framePath.length ? frameOrigin(framePath) : null;
  if (framePath.length && !frameRoot) {
    return {
      ok: false,
      reason: 'frame-not-enterable',
      framePath,
      hint: '该 iframe 跨域或尚未加载，无法读取其内容；跨域帧里的元素无法操作',
    };
  }
  const root = frameRoot ? frameRoot.doc : document;
  const sel = ${JSON.stringify(sel)};
  const label = ${JSON.stringify(label)};
  const nth = ${targetNth};
  // 注意：偏移不能在滚动前算（见下方 scrollIntoView 后的重算）
  ${normalizeLabel.toString()}
  ${compactLabel.toString()}
  ${textMatchRank.toString()}
  ${pickTextCandidate.toString()}
  const ownText = (node) => {
    let out = '';
    const children = node && node.childNodes ? node.childNodes : [];
    for (const child of children) if (child.nodeType === 3) out += child.nodeValue;
    return String(out).replace(/\\s+/g, ' ').trim();
  };
  const isVisible = (node) => {
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(node);
    if (!style) return true;
    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
  };
  const depthOf = (node) => {
    let depth = 0;
    let cur = node;
    while (cur && cur.parentElement) { depth += 1; cur = cur.parentElement; }
    return depth;
  };
  const escapeId = (value) => {
    try {
      return typeof CSS !== 'undefined' && CSS && typeof CSS.escape === 'function' ? CSS.escape(value) : String(value);
    } catch (err) { return String(value); }
  };
  const cssPath = (node) => {
    try {
      if (!node || node.nodeType !== 1) return '';
      if (node.id) return '#' + escapeId(node.id);
      const parts = [];
      let cur = node;
      while (cur && cur.nodeType === 1 && parts.length < 6) {
        if (cur.id) { parts.unshift('#' + escapeId(cur.id)); break; }
        let part = String(cur.tagName || '').toLowerCase();
        const parent = cur.parentElement;
        const siblings = parent && parent.childNodes
          ? Array.prototype.filter.call(parent.childNodes, (c) => c && c.nodeType === 1 && c.tagName === cur.tagName)
          : [];
        if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(cur) + 1) + ')';
        parts.unshift(part);
        cur = parent;
      }
      return parts.join(' > ');
    } catch (err) { return ''; }
  };
  const brief = (node, index) => ({
    n: index + 1,
    tag: String(node.tagName || '').toLowerCase(),
    text: String(node.innerText || node.value || node.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 60),
    selector: cssPath(node),
  });
  const MAX_BRIEFS = ${MAX_CLICK_CANDIDATES};
  const briefsOf = (list) => list.slice(0, MAX_BRIEFS).map(brief);
  let el = null;
  let matched = 0;
  let candidates = [];
  if (sel) {
    const list = Array.prototype.slice.call(root.querySelectorAll(sel));
    matched = list.length;
    if (!list.length) return { ok: false, reason: 'selector-not-found', count: 0 };
    candidates = briefsOf(list);
    el = list[nth - 1] || null;
    if (!el) return { ok: false, reason: 'nth-out-of-range', count: matched, candidates };
  } else if (label) {
    // text 模式不下探 iframe：跨 frame 请用 snapshot 给出的 "iframe >>> selector" 选择器
    const bodyRoot = root.body || root.documentElement;
    const scope = bodyRoot ? Array.prototype.slice.call(bodyRoot.querySelectorAll('*')) : [];
    const seen = new Set();
    const found = [];
    const consider = (node, raw) => {
      if (!node || seen.has(node)) return;
      const rank = textMatchRank(raw, label);
      if (rank < 0) return;
      if (!isVisible(node)) return;
      seen.add(node);
      const rect = node.getBoundingClientRect();
      found.push({ node, rank, depth: depthOf(node), area: rect.width * rect.height, order: found.length });
    };
    for (const node of scope) consider(node, ownText(node));
    const labelled = 'a[href], button, [role], input, textarea, select, label, [aria-label], [title], [alt]';
    for (const node of Array.prototype.slice.call(bodyRoot ? bodyRoot.querySelectorAll(labelled) : [])) {
      consider(
        node,
        node.getAttribute('aria-label') ||
          node.getAttribute('title') ||
          node.getAttribute('alt') ||
          node.value ||
          node.getAttribute('placeholder') ||
          '',
      );
    }
    const picked = pickTextCandidate(found, nth);
    matched = picked.count;
    if (!matched) return { ok: false, reason: 'text-not-found', count: 0 };
    candidates = briefsOf(picked.ranked.map((item) => item.node));
    if (!picked.picked) return { ok: false, reason: 'nth-out-of-range', count: matched, candidates };
    el = picked.picked.node;
  }
  if (!el) return { ok: false, reason: 'selector-not-found', count: 0 };
  try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch (err) {}
  // ⚠️ scrollIntoView 会同时滚动 iframe 内部与祖先（主文档），滚动前的 frame 偏移已失效。
  //    必须在滚动之后再取一次 frame 位置，否则 hover / 真实鼠标点击会偏出几百像素（实测过）。
  const origin = framePath.length ? frameOrigin(framePath) : null;
  const offsetX = origin ? origin.x : 0;
  const offsetY = origin ? origin.y : 0;
  const rect = el.getBoundingClientRect();
  // 统一换算到主文档坐标系：hover / 真实鼠标点击用的是主文档 client 坐标
  const left = rect.left + offsetX;
  const top = rect.top + offsetY;
  const right = left + rect.width;
  const bottom = top + rect.height;
  const inViewport =
    rect.width > 0 &&
    rect.height > 0 &&
    bottom > 0 &&
    top < (window.innerHeight || 0) &&
    right > 0 &&
    left < (window.innerWidth || 0);
  const result = {
    ok: true,
    tag: String(el.tagName || '').toLowerCase(),
    text: String(el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 120),
    selector: (framePath.length ? framePath.join(' >>> ') + ' >>> ' : '') + cssPath(el),
    matched,
    inViewport,
    rect: {
      x: Math.round(left),
      y: Math.round(top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      centerX: Math.round(left + rect.width / 2),
      centerY: Math.round(top + rect.height / 2),
    },
  };
  if (matched > 1) {
    result.nth = nth;
    if (candidates.length) result.candidates = candidates;
  }
  return result;
})()
`;
}

/**
 * 下拉选择脚本（仅原生 <select>）。
 *
 * 为什么不复用 browser_click：<select> 的选项在收起状态下不可见，原生弹层由浏览器自己渲染、
 * DOM 里没有展开的 option，点不开也点不中 —— 只能按 value/label 直接选中。
 * 自定义下拉（div + role=option）不在本脚本范围，返回 not-a-select 让模型改用 click。
 */
function buildSelectScript({ selector, value, text, values, nth } = {}) {
  const rawSelector = typeof selector === 'string' && selector.trim() ? selector.trim() : '';
  const parsed = splitFrameSelector(rawSelector);
  const sel = parsed.target;
  const wantedValues = Array.isArray(values) ? values.map((item) => String(item ?? '')) : [];
  if (value !== undefined && value !== null && String(value) !== '') wantedValues.push(String(value));
  const wantedLabel = typeof text === 'string' ? text.trim() : '';
  const targetNth = Number.isFinite(Number(nth)) && Number(nth) >= 1 ? Math.floor(Number(nth)) : 1;
  return `
(() => {
  const sel = ${JSON.stringify(sel)};
  const wantedValues = ${JSON.stringify(wantedValues)};
  const wantedLabel = ${JSON.stringify(wantedLabel)};
  const nth = ${targetNth};
  ${normalizeLabel.toString()}
  ${compactLabel.toString()}
  ${textMatchRank.toString()}
  const framePath = ${JSON.stringify(parsed.framePath)};
  ${frameOrigin.toString()}
  const origin = framePath.length ? frameOrigin(framePath) : null;
  if (framePath.length && !origin) {
    return {
      ok: false,
      reason: 'frame-not-enterable',
      framePath,
      hint: '该 iframe 跨域或尚未加载，无法读取其内容；跨域帧里的元素无法操作',
    };
  }
  const root = origin ? origin.doc : document;
  const el = sel ? root.querySelector(sel) : null;
  if (!el) return { ok: false, reason: 'selector-not-found' };
  const tag = String(el.tagName || '').toLowerCase();
  if (tag !== 'select') {
    return {
      ok: false,
      reason: 'not-a-select',
      tag,
      hint: '这是自定义下拉，不是原生 <select>；请用 browser_click 点开它再点选项',
    };
  }
  const options = Array.prototype.slice.call(el.options).map((opt, index) => ({
    index,
    value: String(opt.value ?? ''),
    label: String(opt.label || opt.text || '').trim(),
    disabled: Boolean(opt.disabled),
  }));
  if (!options.length) return { ok: false, reason: 'no-options' };
  // 优先级：value 精确 → label 精确/前缀/包含（复用五级文案匹配）
  const pickByValue = (target) => options.filter((opt) => opt.value === target);
  const pickByLabel = (target) => {
    const ranked = options
      .map((opt) => ({ opt, rank: textMatchRank(opt.label, target) }))
      .filter((item) => item.rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.opt.index - b.opt.index);
    return ranked.map((item) => item.opt);
  };
  let chosen = [];
  if (wantedValues.length) {
    for (const target of wantedValues) {
      const hit = pickByValue(target)[0] || pickByLabel(target)[0];
      if (hit) chosen.push(hit);
    }
  } else if (wantedLabel) {
    chosen = pickByLabel(wantedLabel).slice(0, el.multiple ? undefined : 1);
  }
  if (!chosen.length) {
    return {
      ok: false,
      reason: 'option-not-found',
      multiple: Boolean(el.multiple),
      options: options.slice(0, 20),
    };
  }
  if (!el.multiple) chosen = [chosen[Math.min(nth - 1, chosen.length - 1)]];
  for (const opt of options) {
    el.options[opt.index].selected = chosen.some((item) => item.index === opt.index);
  }
  // React/Vue 受控组件要看 value 变化：走原生 setter 再派发 input/change
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  const nextValue = chosen[0] ? chosen[0].value : '';
  try {
    if (setter && setter.set) setter.set.call(el, nextValue);
    else el.value = nextValue;
  } catch (err) {}
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return {
    ok: true,
    multiple: Boolean(el.multiple),
    value: el.value,
    selected: chosen.map((opt) => ({ value: opt.value, label: opt.label })),
  };
})()
`;
}

/**
 * 键名别名表：统一收成 Electron sendInputEvent 认的 accelerator 名称。
 * 模型经常写 esc / enter / ctrl，这里一次性兼容掉，不要让模型去猜大小写。
 */
const KEY_ALIASES = {
  esc: 'Escape',
  escape: 'Escape',
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  space: 'Space',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  up: 'Up',
  arrowup: 'Up',
  down: 'Down',
  arrowdown: 'Down',
  left: 'Left',
  arrowleft: 'Left',
  right: 'Right',
  arrowright: 'Right',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
};

/** 修饰键别名：sendInputEvent 的 modifiers 只认小写英文名 */
const MODIFIER_ALIASES = {
  ctrl: 'control',
  control: 'control',
  shift: 'shift',
  alt: 'alt',
  option: 'alt',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta',
};

/**
 * 解析键名 / 组合键，如 "Enter"、"Escape"、"Control+A"、"Ctrl+Shift+K"。
 *
 * 拆法：除最后一段外，能识别成修饰键的都算修饰键；最后一段是主键。
 * 这样 "Control+A"（A 是字母）与 "Ctrl+Enter" 都能正确拆开。
 */
function parseKeySpec(input) {
  const raw = String(input ?? '').trim();
  if (!raw) throw new Error('press_key requires a key (e.g. "Enter", "Escape", "Control+A")');
  const parts = raw
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) throw new Error(`invalid key specification: ${raw}`);

  const modifiers = [];
  let mainKey = '';
  parts.forEach((part, index) => {
    const lower = part.toLowerCase();
    const isLast = index === parts.length - 1;
    const modifier = MODIFIER_ALIASES[lower];
    if (!isLast && modifier) {
      if (!modifiers.includes(modifier)) modifiers.push(modifier);
      return;
    }
    mainKey = part;
  });

  const alias = KEY_ALIASES[mainKey.toLowerCase()];
  let keyCode = alias || mainKey;
  // 单字符统一大写（Electron 用 accelerator 名称，小写字母在部分平台不触发）
  if (!alias && keyCode.length === 1) keyCode = keyCode.toUpperCase();
  // F1–F24 原样保留大写
  if (!alias && /^f\d{1,2}$/i.test(keyCode)) keyCode = keyCode.toUpperCase();

  const printable = keyCode.length === 1;
  return { keyCode, modifiers, printable };
}

function canGoBack(webContents) {
  const history = webContents.navigationHistory;
  if (history && typeof history.canGoBack === 'function') return Boolean(history.canGoBack());
  if (typeof webContents.canGoBack === 'function') return Boolean(webContents.canGoBack());
  return false;
}

function canGoForward(webContents) {
  const history = webContents.navigationHistory;
  if (history && typeof history.canGoForward === 'function') return Boolean(history.canGoForward());
  if (typeof webContents.canGoForward === 'function') return Boolean(webContents.canGoForward());
  return false;
}

function goBack(webContents) {
  const history = webContents.navigationHistory;
  if (history && typeof history.goBack === 'function') return history.goBack();
  if (typeof webContents.goBack === 'function') return webContents.goBack();
  return undefined;
}

function goForward(webContents) {
  const history = webContents.navigationHistory;
  if (history && typeof history.goForward === 'function') return history.goForward();
  if (typeof webContents.goForward === 'function') return webContents.goForward();
  return undefined;
}

/**
 * 点击后自校验用的轻量指纹。
 *
 * 为什么不用 innerHTML 长度：串行化整页 DOM 在长列表页上要几十毫秒且内存抖动，
 * 只数元素个数就够了（导航、弹层、列表刷新都会让数量变）—— 目的是判断「变没变」，不是「变了多少」。
 */
const PAGE_FINGERPRINT_SCRIPT = `({
  url: location.href,
  title: document.title || '',
  nodes: document.body ? document.body.getElementsByTagName('*').length : 0,
})`;

/** 取一次页面指纹；页面正在导航/已销毁时返回 null（由调用方用 verified=false 表达不确定性） */
async function readPageFingerprint(tab) {
  const webContents = tab && tab.view ? tab.view.webContents : null;
  if (!webContents) return null;
  if (typeof webContents.isDestroyed === 'function' && webContents.isDestroyed()) return null;
  try {
    const data = await webContents.executeJavaScript(PAGE_FINGERPRINT_SCRIPT, true);
    return data && typeof data === 'object' ? data : null;
  } catch (err) {
    return null;
  }
}

/**
 * session 级网络请求订阅分发器。
 *
 * 为什么不用 per-webContents 监听：Electron 的 webRequest 只存在于 session 上，
 * 而且 onCompleted / onErrorOccurred **每个事件只允许一个监听器**——再注册一次会静默替掉前一个。
 * 所以这里按 session 只装一次钩子，内部用 Set 分发给所有 panel 实例，
 * 每个 panel 再按 details.webContentsId 认领自己标签的请求。
 *
 * @returns {Function} 取消订阅（panel 关闭时必须调，否则 Set 里会积残留）
 */
const SESSION_NETWORK_SINKS = new WeakMap();

function subscribeSessionNetwork(session, handler) {
  if (!session || !session.webRequest) return () => {};
  let sinks = SESSION_NETWORK_SINKS.get(session);
  if (!sinks) {
    sinks = new Set();
    SESSION_NETWORK_SINKS.set(session, sinks);
    const dispatch = (details) => {
      // 一个订阅者抛错不能影响其它 panel / 不能把事件循环带隧
      for (const sink of sinks) {
        try {
          sink(details);
        } catch (error) {
          // 忽略：网络采集是诊断辅助，绝不影响页面本身
        }
      }
    };
    try {
      session.webRequest.onCompleted((details) => dispatch({ ...details, failed: false }));
      session.webRequest.onErrorOccurred((details) => dispatch({ ...details, failed: true }));
    } catch (error) {
      return () => {};
    }
  }
  sinks.add(handler);
  return () => {
    sinks.delete(handler);
  };
}

/**
 * console-message 事件参数归一化。
 *
 * Electron 新旧签名不同：旧版 (event, level:number, message, line, sourceId)，
 * 新版 (event, details:{level,message,lineNumber,sourceId})。两种都收，避免升级壳后日志突然空白。
 */
function normalizeConsoleArgs(args) {
  const second = args && args[1];
  if (second && typeof second === 'object') {
    const level = second.level ?? 'info';
    return {
      level: typeof level === 'string' ? level : String(level),
      levelCode: typeof level === 'number' ? level : null,
      message: String(second.message ?? ''),
      line: Number(second.lineNumber) || null,
      source: String(second.sourceId ?? ''),
    };
  }
  const code = Number(second);
  // 现行 Electron 文档：0=verbose 1=info 2=warning 3=error；旧版语义不同，所以额外保留原始数字
  const labels = { 0: 'verbose', 1: 'info', 2: 'warning', 3: 'error' };
  return {
    level: labels[code] || 'log',
    levelCode: Number.isFinite(code) ? code : null,
    message: String(args && args[2] !== undefined ? args[2] : ''),
    line: Number(args && args[3]) || null,
    source: String((args && args[4]) ?? ''),
  };
}

/** 网络请求归一化：丢弃 data/blob/file 这类非 HTTP 流量，URL 截断防单条过长 */
function normalizeNetworkEntry(details) {
  const url = String(details?.url ?? '');
  if (!url) return null;
  if (/^(data|blob|file|about|devtools):/i.test(url)) return null;
  const failed = Boolean(details?.failed);
  const entry = {
    method: String(details?.method ?? 'GET').toUpperCase(),
    url: url.length > 300 ? `${url.slice(0, 297)}...` : url,
    status: failed ? null : Number(details?.statusCode) || null,
    resourceType: String(details?.resourceType ?? 'other'),
    fromCache: Boolean(details?.fromCache),
    failed,
    at: Date.now(),
  };
  if (failed) entry.error = String(details?.error ?? 'request failed');
  return entry;
}

/**
 * evaluate 结果清洗。
 *
 * executeJavaScript 的返回值会被结构化克隆，但 DOM 节点 / 函数 / 循环引用会让它直接抛错；
 * 结果是字符串或巨型对象时又可能把上下文撑爆 —— 这里统一收成「可安全回传的 JSON 值」。
 */
function sanitizeEvaluateResult(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') {
    return value.length > MAX_EVALUATE_RESULT_LENGTH
      ? `${value.slice(0, MAX_EVALUATE_RESULT_LENGTH)}…（已截断，原长 ${value.length} 字符）`
      : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  try {
    const json = JSON.stringify(value);
    if (typeof json !== 'string') return String(value);
    if (json.length > MAX_EVALUATE_RESULT_LENGTH) {
      return `${json.slice(0, MAX_EVALUATE_RESULT_LENGTH)}…（结果已截断，原长 ${json.length} 字符）`;
    }
    return JSON.parse(json);
  } catch (error) {
    // 含 DOM 节点 / 函数 / 循环引用：给一句能看懂的话，而不是把 500 招回给模型
    return `[无法序列化的返回值：${error instanceof Error ? error.message : String(error)}]`;
  }
}

/**
 * 延迟取 electron.nativeImage。
 *
 * 单测跑在纯 Node 下（没有 electron 模块），顶层 require 会直接崩；
 * 这里只在真的需要缩放整页截图时才试取，取不到就返回原图。
 */
function loadNativeImage() {
  try {
    // eslint-disable-next-line global-require
    const { nativeImage } = require('electron');
    return nativeImage || null;
  } catch (error) {
    return null;
  }
}

/**
 * 对话框拦截脚本。
 *
 * Electron 对 window.alert/confirm/prompt 默认弹**原生 modal**：渲染进程同步阻塞，
 * executeJavaScript 也拿不到返回 —— 对 agent 表现为「工具调用卡死」，对人表现为
 * 「莫名其妙出现一个自己没触发的弹窗」。这里在 dom-ready 时覆写这三个 API：
 * 记录通过 console 通道回传，并立即按策略返回，页面逻辑照常往下走。
 *
 * 覆盖范围与局限：
 *   - 只覆盖主文档的 window.alert / confirm / prompt；
 *   - 覆盖不到 iframe 内的页面，也拦不住 beforeunload 的离开确认；
 *   - 页面若在 dom-ready 之前（<head> 内联脚本）就调用，仍会漏。
 */
function buildDialogHookScript(policy = {}) {
  const accept = Boolean(policy.accept);
  const promptText = typeof policy.promptText === 'string' ? policy.promptText : '';
  return `
(() => {
  const ACCEPT = ${accept ? 'true' : 'false'};
  const PROMPT_TEXT = ${JSON.stringify(promptText)};
  const MARKER = ${JSON.stringify(DIALOG_MARKER)};
  if (window.__simeDialogHook) {
    // 只更新策略：重复包裹会让同一句话被记两次
    if (window.__simeDialogPolicy) {
      window.__simeDialogPolicy.accept = ACCEPT;
      window.__simeDialogPolicy.promptText = PROMPT_TEXT;
    }
    return 'updated';
  }
  const policy = { accept: ACCEPT, promptText: PROMPT_TEXT };
  window.__simeDialogHook = true;
  window.__simeDialogPolicy = policy;
  const clip = (value) => String(value === undefined || value === null ? '' : value).slice(0, 500);
  const emit = (record) => {
    try {
      record.at = Date.now();
      console.info(MARKER + JSON.stringify(record));
    } catch (err) {}
  };
  try {
    window.alert = function (message) {
      emit({ type: 'alert', message: clip(message), answer: null });
    };
    window.confirm = function (message) {
      const answer = Boolean(policy.accept);
      emit({ type: 'confirm', message: clip(message), answer });
      return answer;
    };
  } catch (err) {}
  try {
    window.prompt = function (message, defaultValue) {
      const fallback = defaultValue === undefined || defaultValue === null ? '' : String(defaultValue);
      const answer = policy.accept ? (policy.promptText || fallback) : null;
      emit({ type: 'prompt', message: clip(message), answer });
      return answer;
    };
  } catch (err) {}
  return 'hooked';
})()
`;
}

/** 聚焦脚本：支持 `iframe >>> selector`，返回字符串供调用方判断结果 */
function buildFocusScript(selector) {
  const parsed = splitFrameSelector(String(selector ?? ''));
  return `
(() => {
  const framePath = ${JSON.stringify(parsed.framePath)};
  ${frameOrigin.toString()}
  const origin = framePath.length ? frameOrigin(framePath) : null;
  if (framePath.length && !origin) return 'frame-not-enterable';
  const root = origin ? origin.doc : document;
  const el = root.querySelector(${JSON.stringify(parsed.target)});
  if (!el) return 'selector-not-found';
  if (typeof el.focus === 'function') el.focus();
  return root.activeElement === el ? 'focused' : 'not-focusable';
})()
`;
}

/** 解析页面回传的对话框记录；不是记录行就返回 null（由调用方当普通日志处理） */
function parseDialogRecord(message) {
  const text = typeof message === 'string' ? message : '';
  if (!text.startsWith(DIALOG_MARKER)) return null;
  try {
    const payload = JSON.parse(text.slice(DIALOG_MARKER.length));
    if (!payload || typeof payload !== 'object') return null;
    const type = String(payload.type || '');
    if (type !== 'alert' && type !== 'confirm' && type !== 'prompt') return null;
    return {
      type,
      message: String(payload.message ?? '').slice(0, MAX_CONSOLE_MESSAGE_LENGTH),
      answer: payload.answer === undefined ? null : payload.answer,
      at: Number(payload.at) || Date.now(),
    };
  } catch (error) {
    return null;
  }
}

/**
 * 创建多标签浏览器内核。
 *
 * @param {object} options
 * @param {Function} options.WebContentsView  Electron 的 WebContentsView 构造器（测试可注入假实现）
 * @param {string}  [options.partition]       session 分区名（所有标签共享，登录态一致）
 * @param {Function} [options.log]            日志
 * @param {Function} [options.onState]        状态变化回调（state 对象，含 tabs）
 * @param {Function} [options.onShowRequest]  需要把浏览器窗口显示出来时回调（渲染进程据此展开）
 * @param {Function} [options.onCommand]      需要渲染层配合的动作（如 { type: 'focus-address' }）
 */
function createBrowserPanel(options = {}) {
  const WebContentsView = options.WebContentsView;
  const partition = options.partition || DEFAULT_PARTITION;
  const log = typeof options.log === 'function' ? options.log : () => {};
  const onState = typeof options.onState === 'function' ? options.onState : () => {};
  const onShowRequest = typeof options.onShowRequest === 'function' ? options.onShowRequest : () => {};
  const onCommand = typeof options.onCommand === 'function' ? options.onCommand : () => {};

  /** @type {Map<number, {id:number, view:any, url:string, title:string, favicon:string|null, loading:boolean, error:any, attached:boolean}>} */
  const tabs = new Map();
  let activeTabId = null;
  let nextTabId = 1;
  let hostWindow = null;
  /** 内容区矩形：由渲染进程上报（标签条 + 工具栏之下） */
  let contentBounds = { x: 0, y: 0, width: 0, height: 0, visible: false };

  /**
   * 渲染层是否上报过 bounds。
   *
   * 用来区分「从未上报」（壳刚启动 / 还没布局）与「用户明确收起」（上报了 visible:false）：
   * 前者不能当成收起，否则 browser_open 到首次上报之间那一帧会被误判成 409；
   * 后者必须当成收起，否则用户点关闭后 AI 仍能读页面——界面安静、背后仍在读。
   */
  let boundsReported = false;
  /** session 网络钩子的退订函数（同一 panel 只挂一次） */
  let networkUnsubscribe = null;

  /**
   * AI 是否被允许读取本浏览器（与 bridge 的闸同一个含义）。
   *
   * 为什么 panel 也要知道：元信息采集（正文字符数 + h1/h2 标题）本身也是一次「读页面」。
   * 如果只在 bridge 拦，用户关掉开关后主进程照样解析页面结构并广播，
   * 那就和「关了就什么都没读」的承诺对不上——授权边界应当在采集这一步就收口。
   */
  let aiReadEnabled = options.aiReadEnabled === true;

  function isAlive(tab) {
    return Boolean(tab && tab.view && tab.view.webContents && !tab.view.webContents.isDestroyed());
  }

  function activeTab() {
    if (activeTabId == null) return null;
    const tab = tabs.get(activeTabId);
    return tab && isAlive(tab) ? tab : null;
  }

  function tabView(tab) {
    return tab && isAlive(tab) ? tab.view : null;
  }

  /** 只有「激活 + 有真实页面 + 内容区可见」的标签才占位，其余收敛 0 尺寸 */
  function shouldShow(tab) {
    if (!tab || tab.id !== activeTabId) return false;
    if (!contentBounds.visible) return false;
    return Boolean(tab.url) && tab.url !== 'about:blank';
  }

  function syncBounds() {
    for (const tab of tabs.values()) {
      const view = tabView(tab);
      if (!view) continue;
      if (shouldShow(tab)) {
        view.setBounds({
          x: contentBounds.x,
          y: contentBounds.y,
          width: contentBounds.width,
          height: contentBounds.height,
        });
      } else {
        view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      }
    }
  }

  function tabSnapshot(tab) {
    const webContents = tabView(tab) ? tab.view.webContents : null;
    return {
      id: tab.id,
      url: tab.url,
      title: tab.title,
      favicon: tab.favicon,
      loading: tab.loading,
      active: tab.id === activeTabId,
      canGoBack: webContents ? canGoBack(webContents) : false,
      canGoForward: webContents ? canGoForward(webContents) : false,
      error: tab.error,
      // 页面元信息（给对话侧感知条）：采集前为 null / []。
      // 这两个字段必须随每次广播一起下发，否则 collectTabMeta 采了也没人看得到。
      chars: tab.chars ?? null,
      headings: Array.isArray(tab.headings) ? tab.headings : [],
    };
  }

  function getState() {
    const current = activeTab();
    const list = [...tabs.values()].map(tabSnapshot);
    const focused = list.find((item) => item.active) ?? null;
    return {
      open: tabs.size > 0,
      visible: Boolean(contentBounds.visible && focused && focused.url && focused.url !== 'about:blank'),
      activeTabId,
      tabCount: tabs.size,
      tabs: list,
      // 兼容字段：均指「激活标签」，工具层与旧调用方不必关心多标签细节
      url: focused?.url ?? '',
      title: focused?.title ?? '',
      loading: current ? current.loading : false,
      canGoBack: focused?.canGoBack ?? false,
      canGoForward: focused?.canGoForward ?? false,
      error: focused?.error ?? null,
    };
  }

  /** 状态广播：渲染进程的标签条 / 地址栏 / 前进后退按钮全靠它 */
  function emitState() {
    try {
      onState(getState());
    } catch (error) {
      log(`[browser] onState failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function attach(tab) {
    if (!hostWindow || !tab || !tabView(tab)) return;
    if (tab.attached) return;
    try {
      hostWindow.contentView.addChildView(tab.view);
      tab.attached = true;
    } catch (error) {
      log(`[browser] attach failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function detach(tab) {
    if (!hostWindow || !tab || !tab.attached) return;
    try {
      hostWindow.contentView.removeChildView(tab.view);
    } catch (error) {
      log(`[browser] detach failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    tab.attached = false;
  }

  /**
   * 给渲染层发命令的容错包装：渲染层已销毁 / 回调抛错都不该影响浏览器本身。
   * 与 onShowRequestSafe 同理——命令只是「顺手帮用户聚焦输入框」，失败就退化。
   */
  function onCommandSafe(payload) {
    try {
      onCommand(payload);
    } catch (error) {
      log(`[browser] onCommand failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function onShowRequestSafe(url) {
    try {
      onShowRequest({ url: url || '' });
    } catch (error) {
      log(`[browser] onShowRequest failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function loadUrl(tab, rawUrl) {
    // 直连导航：地址栏输入、agent 的 browser_navigate 都走这里，允许打开本地文件
    const target = normalizeUrl(rawUrl, { allowFile: true });
    if (!target) {
      tab.error = { code: 'invalid-url', message: `invalid url: ${String(rawUrl ?? '')}`, url: '' };
      emitState();
      return getState();
    }
    tab.url = target;
    tab.error = null;
    syncBounds();
    emitState();
    try {
      await tab.view.webContents.loadURL(target);
    } catch (error) {
      // 导航失败（DNS / 证书 / 连接重置）在 Electron 里表现为 reject；记下来交给调用方展示
      tab.error = { code: 'load-failed', message: error instanceof Error ? error.message : String(error), url: target };
      log(`[browser] loadURL rejected: ${tab.error.message}`);
    }
    syncBounds();
    emitState();
    return getState();
  }

  /**
   * 页面元信息采集脚本：正文字符数 + 前 12 个标题。
   * 只取「长度」与「标题」，不取正文——感知条不需要正文，存正文既占内存又越过授权边界。
   */
  const TAB_META_SCRIPT = `(() => {
  try {
    const text = document.body ? document.body.innerText || '' : '';
    const headings = Array.from(document.querySelectorAll('h1, h2'))
      .slice(0, 12)
      .map((el) => (el.textContent || '').trim().slice(0, 60))
      .filter(Boolean);
    return { chars: text.length, headings };
  } catch {
    return null;
  }
})();`;

  /**
   * 采一次元信息并广播。
   * 失败场景（页面已销毁 / 跨域子文档 / CSP 禁止注入）一律静默：
   * 感知条宁可显示「体量未知」，也不能因为采集失败就把报错弹到用户面前。
   */
  async function collectTabMeta(tab) {
    // 未授权就什么都不读：连体量与标题也不采
    if (!aiReadEnabled || !isAlive(tab)) return;
    try {
      const meta = await tab.view.webContents.executeJavaScript(TAB_META_SCRIPT, true);
      if (!meta || typeof meta.chars !== 'number') return;
      tab.chars = meta.chars;
      tab.headings = Array.isArray(meta.headings) ? meta.headings : [];
      emitState();
    } catch {
      /* 保持未知，不打断流程 */
    }
  }

  /**
   * 给一个标签装上浏览器级快捷键（主进程兜底）。
   *
   * 为什么必须装在主进程：焦点在网页里时渲染层的 window keydown 收不到
   * （网页是独立的 WebContentsView），而「正在看网页时按 Ctrl+T / Ctrl+L」恰恰最常用。
   * 渲染层只负责外壳有焦点时的同名快捷键，两边按焦点天然互斥，不会重复触发。
   *
   * 只处理浏览器级按键，未命中一律放行 —— 页面自己的快捷键（VS Code Web 等）不受影响；
   * 带 Shift 的组合也交回页面：Ctrl+Shift+T「恢复关闭的标签」未实现，就不把 Ctrl+Shift+T 变成新建。
   *
   * 从 createTab 抽出来：createTab 已经两百多行，装配监听这类「只管挂不管理」的代码
   * 留在里面只会让那个函数更难读、更难测。
   */
  function attachShortcutHandlers(tab, webContents) {
    webContents.on('before-input-event', (event, input) => {
      if (!input || input.type !== 'keyDown') return;
      // Ctrl+Shift+* / Alt+Shift+* 全部交回页面：宁可少一个快捷键，也不做半截行为
      if (input.shift) return;
      const key = String(input.key || '').toLowerCase();
      const mod = input.control || input.meta;
      if (!mod) {
        // Alt+← / Alt+→ 是浏览器的前进后退习惯，与 Ctrl 系分开判
        if (!input.alt) return;
        if (key === 'left') {
          event.preventDefault();
          goBack(webContents);
        } else if (key === 'right') {
          event.preventDefault();
          goForward(webContents);
        }
        return;
      }
      if (key === 't') {
        event.preventDefault();
        // 标签数量到上限时 createTab 会抛错：这里只记日志，不把异常抛进事件循环
        void openTab('').catch((error) => {
          log(`[browser] new tab via shortcut failed: ${error instanceof Error ? error.message : String(error)}`);
        });
      } else if (key === 'w') {
        event.preventDefault();
        // 延迟到本轮事件结束后再销毁自身 webContents，避免在事件派发中把它拆掉
        setTimeout(() => closeTab(tab.id), 0);
      } else if (key === 'l') {
        event.preventDefault();
        onCommandSafe({ type: 'focus-address' });
      } else if (key === 'r') {
        event.preventDefault();
        try {
          webContents.reload();
        } catch (error) {
          /* 页面已销毁：忽略 */
        }
      }
    });
  }

  /** 新建一个标签（自动切到前台） */
  function createTab(rawUrl) {
    if (tabs.size >= MAX_TABS) {
      throw new Error(`too many browser tabs (max ${MAX_TABS})`);
    }
    if (typeof WebContentsView !== 'function') {
      throw new Error('WebContentsView is not available');
    }

    const id = nextTabId++;
    const view = new WebContentsView({
      webPreferences: {
        partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
      },
    });
    const tab = {
      id,
      view,
      url: '',
      title: '',
      favicon: null,
      loading: false,
      error: null,
      attached: false,
      // 诊断数据（只读旁路）：控制台日志 / 网络请求 / 被拦截的对话框，环形缓冲
      console: [],
      network: [],
      dialogs: [],
      // 对话框自动应答策略：accept=true 时 confirm 返回 true、prompt 返回 promptText
      dialogPolicy: { accept: false, promptText: '' },
      // ── 页面元信息（给对话侧感知条用，不是给 AI 读的）──
      // 只在主文档加载完成时采一次：正文字符数 + 前若干个标题。
      // 为什么不在每次广播时实时算：executeJavaScript 有往返开销，而且标题几乎不变；
      // 为什么不存正文：感知条只需要「这页多大、分几块」，存正文既占内存又越过授权边界。
      chars: null,
      headings: [],
    };
    tabs.set(id, tab);
    activeTabId = id;

    const webContents = view.webContents;

    webContents.setWindowOpenHandler(({ url }) => {
      // target=_blank：在**新标签**里打开（Chrome 行为），而不是顶掉当前页。
      // 当前页本身是本地文件时，才允许它再打开本地文件（产物 HTML 里点 <a target=_blank>）。
      const fromLocalFile = /^file:\/\//i.test(tab.url || '');
      const target = normalizeUrl(url, { allowFile: fromLocalFile });
      if (target) {
        try {
          const opened = createTab(target);
          void loadUrl(opened, target);
          onShowRequestSafe(target);
        } catch (error) {
          log(`[browser] open new tab failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      return { action: 'deny' };
    });

    webContents.on('will-navigate', (event, url) => {
      // 页面自己发起的跳转：默认只放行远程页面。
      // 例外：当前页本身就是本地文件时，允许继续跳本地文件（产物 HTML 之间互链、点同目录图片都靠这条），
      // 远程页面依旧没法把用户带到 file:// 上。
      const fromLocalFile = /^file:\/\//i.test(tab.url || '');
      if (!isSafeUrl(url) && !(fromLocalFile && isLocalFileUrl(url))) {
        event.preventDefault();
        tab.error = { code: 'blocked-scheme', message: `blocked navigation: ${url}`, url };
        log(`[browser] blocked navigation: ${url}`);
        emitState();
      }
    });

    // beforeunload 拦路：页面弹「确定要离开吗」时一律放行。
    //
    // 为什么放行而不是转成可应答的 dialog：beforeunload 走的是 Chromium 自己的离开确认流程，
    // 不受 window.confirm 覆写影响，也没有 "静默拒绝" 这个选项——不放行就只能等人手点，
    // agent 的 browser_navigate / 关闭标签会卡在这一步。
    webContents.on('will-prevent-unload', (event) => {
      event.preventDefault();
      log('[browser] beforeunload suppressed (leave-confirmation skipped)');
    });

    webContents.on('did-start-loading', () => {
      tab.loading = true;
      tab.error = null;
      emitState();
    });
    webContents.on('did-stop-loading', () => {
      tab.loading = false;
      emitState();
    });
    // 主文档加载完成后再采一次元信息：此时 innerText 才稳定
    webContents.on('did-finish-load', () => {
      void collectTabMeta(tab);
    });
    webContents.on('did-navigate', (_event, url) => {
      if (url) tab.url = url;
      syncBounds();
      emitState();
    });
    webContents.on('did-navigate-in-page', (_event, url) => {
      if (url) tab.url = url;
      emitState();
    });
    webContents.on('page-title-updated', (_event, title) => {
      if (title) tab.title = title;
      emitState();
    });
    webContents.on('page-favicon-updated', (_event, favicons) => {
      const icon = Array.isArray(favicons) ? favicons.find((item) => typeof item === 'string' && item) : null;
      if (icon) tab.favicon = icon;
      emitState();
    });
    webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      // -3 = ERR_ABORTED：页面自己触发了新导航，属于正常现象，不当作错误上报
      if (!isMainFrame || errorCode === -3) return;
      tab.error = { code: errorCode, message: errorDescription, url: validatedURL };
      log(`[browser] load failed: ${errorCode} ${errorDescription} ${validatedURL}`);
      syncBounds();
      emitState();
    });

    // ── 诊断采集：console 与网络请求 ──────────────────────────
    // 两条都是只读旁路：页面照常跑，采集最多丢样本，绝不阻塞或改变页面行为。
    webContents.on('console-message', (...args) => {
      const entry = normalizeConsoleArgs(args);
      const message =
        entry.message.length > MAX_CONSOLE_MESSAGE_LENGTH
          ? `${entry.message.slice(0, MAX_CONSOLE_MESSAGE_LENGTH)}…`
          : entry.message;
      // 对话框记录共用 console 通道回传：识别出来单独存，不污染 console 列表。
      // 用 console 而不是额外 IPC，是因为它天然带着「哪个页面、什么时间」且不影响页面执行。
      const dialog = parseDialogRecord(entry.message);
      if (dialog) {
        tab.dialogs.push(dialog);
        if (tab.dialogs.length > MAX_DIALOG_ENTRIES) {
          tab.dialogs.splice(0, tab.dialogs.length - MAX_DIALOG_ENTRIES);
        }
        return;
      }
      tab.console.push({
        level: entry.level,
        levelCode: entry.levelCode,
        message,
        line: entry.line,
        source: entry.source,
        at: Date.now(),
      });
      if (tab.console.length > MAX_CONSOLE_ENTRIES) {
        tab.console.splice(0, tab.console.length - MAX_CONSOLE_ENTRIES);
      }
    });
    ensureNetworkHook(webContents);

    // 对话框拦截：每次新文档 dom-ready 时重装 —— 导航后页面的 window 上下文已重建，旧覆写自然失效
    webContents.on('dom-ready', () => {
      void webContents.executeJavaScript(buildDialogHookScript(tab.dialogPolicy), true).catch((error) => {
        log(`[browser] dialog hook failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    });

    // 快捷键：焦点在网页里时只有主进程能收到（见 attachShortcutHandlers）
    attachShortcutHandlers(tab, webContents);

    attach(tab);
    syncBounds();

    if (rawUrl) {
      void loadUrl(tab, rawUrl);
    } else {
      emitState();
    }
    return tab;
  }

  /**
   * 打开浏览器并导航到目标页。
   *
   * 语义（对齐 Chrome 心智）：
   *   - 没有标签：新建一个标签并打开（空地址落默认首页）
   *   - 已有标签且传了地址：**新标签**打开（保住用户原来那页）
   *   - 已有标签且没传地址：只把窗口显示出来，保持当前标签（人点浏览器图标就是这种）
   */
  async function open(rawUrl) {
    const explicit = normalizeUrl(rawUrl, { allowFile: true });
    if (tabs.size === 0) {
      const tab = createTab(explicit || DEFAULT_HOME_URL);
      onShowRequestSafe(tab.url || DEFAULT_HOME_URL);
      // 空标签不会触发 loadURL，这里必须自己广播一次：
      // 渲染进程靠 tabCount 判断「现在还有没有页面」——不广播的话它会一直以为标签数是 0，
      // 关掉最后一个标签时也就识别不到「由有变无」，侧栏不会按预期收起。
      emitState();
      return getState();
    }
    if (explicit) {
      createTab(explicit);
      onShowRequestSafe(explicit);
      return getState();
    }
    const current = activeTab();
    onShowRequestSafe(current ? current.url : '');
    emitState();
    return getState();
  }

  /** 新建标签（UI 的「+」与 agent 的 browser_new_tab 都走这里） */
  async function openTab(rawUrl) {
    const target = normalizeUrl(rawUrl, { allowFile: true });
    const tab = createTab(target || '');
    if (!target) {
      onShowRequestSafe('');
      emitState();
      return getState();
    }
    onShowRequestSafe(target);
    return loadUrl(tab, target);
  }

  function closeTab(tabId) {
    const id = Number(tabId);
    const tab = tabs.get(id);
    if (!tab) return getState();
    const index = [...tabs.keys()].indexOf(id);
    detach(tab);
    try {
      if (tab.view.webContents && !tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    } catch (error) {
      log(`[browser] close tab failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    tabs.delete(id);
    if (activeTabId === id) {
      // 关掉当前标签：优先切到「右边那个」，没有则左边（与 Chrome 一致）
      const remaining = [...tabs.keys()];
      const next = remaining[Math.min(index, remaining.length - 1)];
      activeTabId = next ?? null;
    }
    syncBounds();
    emitState();
    return getState();
  }

  function activateTab(tabId) {
    const id = Number(tabId);
    if (!tabs.has(id)) return getState();
    activeTabId = id;
    syncBounds();
    emitState();
    return getState();
  }

  function setBounds(rect, container) {
    contentBounds = clampBounds(rect, container);
    boundsReported = true;
    syncBounds();
    emitState();
    return getState();
  }

  function setHostWindow(window) {
    if (hostWindow === window) return;
    for (const tab of tabs.values()) detach(tab);
    hostWindow = window || null;
    for (const tab of tabs.values()) attach(tab);
    syncBounds();
  }

  /**
   * 网络事件落盘：按 webContentsId 认领到具体标签。
   * session 钩子是所有标签共享的（且只能挂一个），所以这里必须自己筛，
   * 否则 A 标签的请求会被记到 B 标签的诊断列表里。
   */
  function recordNetworkEntry(details) {
    const webContentsId = Number(details?.webContentsId);
    if (!Number.isFinite(webContentsId)) return;
    let owner = null;
    for (const tab of tabs.values()) {
      const webContents = tabView(tab) ? tab.view.webContents : null;
      if (webContents && webContents.id === webContentsId) {
        owner = tab;
        break;
      }
    }
    if (!owner) return;
    const entry = normalizeNetworkEntry(details);
    if (!entry) return;
    owner.network.push(entry);
    if (owner.network.length > MAX_NETWORK_ENTRIES) {
      owner.network.splice(0, owner.network.length - MAX_NETWORK_ENTRIES);
    }
  }

  /** 第一个标签创建时挂上 session 钩子；同一 session 内部只挂一次，后续标签复用分发 */
  function ensureNetworkHook(webContents) {
    if (networkUnsubscribe) return;
    if (!webContents || !webContents.session) return;
    networkUnsubscribe = subscribeSessionNetwork(webContents.session, recordNetworkEntry);
  }

  /** 取当前标签的 webContents（操作类原语都作用于激活标签） */
  function requireActiveWebContents() {
    const tab = activeTab();
    if (!tab) {
      const error = new Error('no active browser tab; call browser_open first');
      error.code = 'browser-not-open';
      throw error;
    }
    return tab.view.webContents;
  }

  async function evaluate(script, options = {}) {
    const source = typeof script === 'string' ? script : String(script ?? '');
    if (!source.trim()) throw new Error('evaluate requires a non-empty script');
    if (source.length > MAX_SCRIPT_LENGTH) throw new Error(`script too long (>${MAX_SCRIPT_LENGTH})`);
    const webContents = requireActiveWebContents();
    const timeoutMs = Math.max(1_000, Number(options.timeoutMs) || EVALUATE_TIMEOUT_MS);
    // executeJavaScript 没有超时参数：页面里写 `while(true)` 或返回永不 settle 的 Promise 时，
    // 调用会永久挂住并把工具调用一起拖死。这里用 Promise.race 抢一个超时错误出去。
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error(
          `evaluate timed out after ${timeoutMs}ms：脚本可能死循环、返回了不会结束的 Promise，或被页面弹窗阻住`,
        );
        error.code = 'evaluate-timeout';
        reject(error);
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
    });
    try {
      const raw = await Promise.race([webContents.executeJavaScript(source, true), timeout]);
      return sanitizeEvaluateResult(raw);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function getText() {
    const text = await requireActiveWebContents().executeJavaScript(
      'document.body ? document.body.innerText : ""',
      true,
    );
    return truncateText(typeof text === 'string' ? text : String(text ?? ''));
  }

  async function snapshot(options = {}) {
    const opts = normalizeSnapshotOptions(options);
    const data = await requireActiveWebContents().executeJavaScript(buildSnapshotScript(opts), true);
    const payload = data && typeof data === 'object' ? data : {};
    const tab = activeTab();
    return {
      url: payload.url ?? tab?.url ?? '',
      title: payload.title ?? tab?.title ?? '',
      tabId: tab?.id ?? null,
      text: truncateText(typeof payload.text === 'string' ? payload.text : ''),
      elements: Array.isArray(payload.elements) ? payload.elements : [],
      // 分页信息原样回给模型：truncated=true 时用 nextOffset 继续翻，而不是重扫一遍
      // 只有「没截断」时 collected 才等于真实总数；截断中一律给 null，避免模型误读
      total: payload.truncated ? null : Number.isFinite(payload.collected) ? payload.collected : 0,
      collected: Number.isFinite(payload.collected) ? payload.collected : 0,
      offset: Number.isFinite(payload.offset) ? payload.offset : opts.offset,
      limit: Number.isFinite(payload.limit) ? payload.limit : opts.limit,
      nextOffset: Number.isFinite(payload.nextOffset) ? payload.nextOffset : null,
      viewportOnly: Boolean(payload.viewportOnly),
      truncated: Boolean(payload.truncated),
      scroll: payload.scroll ?? { y: 0, height: 0 },
    };
  }

  /**
   * 读页面内容：把页面切成语义块整块回传，检索与裁剪交给工具层。
   *
   * 为什么检索不在主进程做：BM25 是无副作用的纯函数，放 Node 侧可单测、可调参、
   * 可复用到「网页 → 产物」等场景；主进程只负责「把页面变成块」，不掺业务策略。
   *
   * 超时：executeJavaScript 本身没有超时参数，超大 DOM 的切块可能跑到好几秒；
   * 这里沿用 evaluate 的做法抢一个超时出去，避免把一次工具调用永久挂住。
   */
  async function readPageBlocks(options = {}) {
    const source = buildPageBlocksScript(options);
    const timeoutMs = Math.max(1_000, Number(options.timeoutMs) || READ_BLOCKS_TIMEOUT_MS);
    const webContents = requireActiveWebContents();
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error(`read timed out after ${timeoutMs}ms：页面过大或渲染进程繁忙`);
        error.code = 'read-timeout';
        reject(error);
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
    });

    let data = null;
    try {
      data = await Promise.race([webContents.executeJavaScript(source, true), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }

    const payload = data && typeof data === 'object' ? data : {};
    const tab = activeTab();
    return {
      url: payload.url ?? tab?.url ?? '',
      title: payload.title ?? tab?.title ?? '',
      tabId: tab?.id ?? null,
      blocks: Array.isArray(payload.blocks) ? payload.blocks : [],
      outline: Array.isArray(payload.outline) ? payload.outline : [],
      totalChars: Number.isFinite(payload.totalChars) ? payload.totalChars : 0,
      totalBlocks: Number.isFinite(payload.totalBlocks) ? payload.totalBlocks : 0,
      truncated: Boolean(payload.truncated),
      frames: payload.frames ?? { total: 0, sameOrigin: 0, crossOrigin: 0 },
      stats: payload.stats ?? { hidden: 0, skipped: 0, duplicates: 0, fallback: false },
      elapsedMs: Number.isFinite(payload.elapsedMs) ? payload.elapsedMs : 0,
    };
  }

  async function click(target = {}) {
    if (!target || (!target.selector && !target.text)) {
      throw new Error('click requires selector or text');
    }
    const nth = Number(target.nth);
    // 点前取一次指纹：点完才能回答「到底生效了吗」，而不是把「点到了元素」当「页面有反应」。
    const tabBefore = activeTab();
    const before = await readPageFingerprint(tabBefore);
    const webContents = requireActiveWebContents();
    // 两种派发方式：
    //   synthetic（默认）：页面内 el.click()，快、不依赖面板可见，且点击后能做指纹自校验；
    //   mouse（realClick）：先定位拿视口坐标，再由主进程发真实鼠标事件。
    //     依赖 pointerdown / mousedown / 真实 :active 的站点前者点不动，才需要它。
    let result;
    let via = 'synthetic';
    if (target.realClick) {
      const located = await webContents.executeJavaScript(
        buildLocateTargetScript({
          selector: target.selector,
          text: target.text,
          nth: Number.isFinite(nth) ? nth : undefined,
        }),
        true,
      );
      if (!located || located.ok === false) return located;
      if (!located.inViewport) {
        return {
          ok: false,
          reason: 'element-not-in-viewport',
          tag: located.tag,
          text: located.text,
          selector: located.selector,
          rect: located.rect,
        };
      }
      const x = located.rect.centerX;
      const y = located.rect.centerY;
      if (typeof webContents.focus === 'function') webContents.focus();
      webContents.sendInputEvent({ type: 'mouseMove', x, y });
      webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
      via = 'mouse';
      result = {
        ok: true,
        tag: located.tag,
        text: located.text,
        ...(located.matched > 1 ? { matched: located.matched, nth: nth || 1 } : {}),
        ...(located.candidates ? { candidates: located.candidates } : {}),
      };
    } else {
      result = await webContents.executeJavaScript(
        buildClickScript({ selector: target.selector, text: target.text, nth: Number.isFinite(nth) ? nth : undefined }),
        true,
      );
    }
    // 根本没点到（没找到/越界）：不等待、不比对，直接回原始错误
    if (!result || result.ok === false) return result;
    // 点击本身是同步返回的，但页面反应（导航、弹层、列表刷新）是异步的：
    // 不等一下就直接取指纹，永远得到「没变化」的误判。
    await new Promise((resolve) => setTimeout(resolve, CLICK_SETTLE_MS));
    const tabAfter = activeTab();
    const after = await readPageFingerprint(tabAfter);
    const openedTab = Boolean(tabBefore && tabAfter && tabBefore.id !== tabAfter.id);
    const navigated = Boolean(before && after && before.url !== after.url);
    const domChanged = Boolean(before && after && before.nodes !== after.nodes);
    return {
      ...result,
      via,
      tabId: tabAfter ? tabAfter.id : null,
      openedTab,
      navigated,
      urlBefore: before ? before.url : '',
      urlAfter: after ? after.url : tabAfter ? tabAfter.url : '',
      titleAfter: after ? after.title : tabAfter ? tabAfter.title : '',
      // 取不到指纹（正在导航/被销毁）时不下「没变化」的结论，改用 verified=false 表达不确定
      verified: Boolean(before && after),
      pageChanged: openedTab || navigated || domChanged,
    };
  }

  /**
   * 悬停：真实鼠标移动（不是 JS 派发事件）。
   *
   * 为什么必须真实：CSS :hover 由浏览器根据指针位置计算，
   * `el.dispatchEvent(new MouseEvent('mouseover'))` 只能触发 JS 监听器、改不了样式 ——
   * 靠 :hover 展开的下拉菜单会「悬停成功但菜单没出现」。
   */
  async function hover(target = {}) {
    if (!target || (!target.selector && !target.text)) {
      throw new Error('hover requires selector or text');
    }
    const webContents = requireActiveWebContents();
    const located = await webContents.executeJavaScript(
      buildLocateTargetScript({ selector: target.selector, text: target.text, nth: target.nth }),
      true,
    );
    if (!located || located.ok === false) return located;
    if (!located.inViewport) {
      return {
        ok: false,
        reason: 'element-not-in-viewport',
        tag: located.tag,
        text: located.text,
        selector: located.selector,
        rect: located.rect,
        hint: '元素不在可视区域（可能被遮挡或滚出视口），先 browser_scroll 或换 selector',
      };
    }
    const x = located.rect.centerX;
    const y = located.rect.centerY;
    if (typeof webContents.focus === 'function') webContents.focus();
    // 先偏移再落到中心：指针本就在同一点时浏览器不会重发 mouseenter，悬停菜单不会展开
    webContents.sendInputEvent({
      type: 'mouseMove',
      x: Math.max(0, x - HOVER_JITTER_PX),
      y: Math.max(0, y - HOVER_JITTER_PX),
    });
    webContents.sendInputEvent({ type: 'mouseMove', x, y });
    await new Promise((resolve) => setTimeout(resolve, ACTION_SETTLE_MS));
    return {
      ok: true,
      hovered: true,
      tag: located.tag,
      text: located.text,
      selector: located.selector,
      matched: located.matched,
      pointer: { x, y },
    };
  }

  /**
   * 按键：走 sendInputEvent（真实键盘事件），支持组合键与先聚焦到指定元素。
   *
   * 用途：Enter 提交搜索、Escape 关弹窗、Tab 切焦点、方向键选项 ——
   * 页面内派发 KeyboardEvent 常常无效（React 合成事件不认、浏览器默认行为也不触发）。
   */
  async function pressKey(target = {}) {
    const spec = parseKeySpec(target.key);
    const webContents = requireActiveWebContents();
    const tabBefore = activeTab();
    const before = await readPageFingerprint(tabBefore);

    if (target.selector) {
      const focusResult = await webContents.executeJavaScript(buildFocusScript(target.selector), true);
      if (focusResult === 'selector-not-found') {
        return { ok: false, reason: 'selector-not-found', selector: target.selector };
      }
    }

    if (typeof webContents.focus === 'function') webContents.focus();
    webContents.sendInputEvent({ type: 'keyDown', keyCode: spec.keyCode, modifiers: spec.modifiers });
    // char 只对可打印字符有意义；Enter/Escape 发 char 反而可能多插一个字符
    if (spec.printable) {
      webContents.sendInputEvent({ type: 'char', keyCode: spec.keyCode, modifiers: spec.modifiers });
    }
    webContents.sendInputEvent({ type: 'keyUp', keyCode: spec.keyCode, modifiers: spec.modifiers });

    await new Promise((resolve) => setTimeout(resolve, ACTION_SETTLE_MS));
    const after = await readPageFingerprint(activeTab());
    const navigated = Boolean(before && after && before.url !== after.url);
    const domChanged = Boolean(before && after && before.nodes !== after.nodes);
    return {
      ok: true,
      pressed: String(target.key),
      keyCode: spec.keyCode,
      modifiers: spec.modifiers,
      verified: Boolean(before && after),
      pageChanged: navigated || domChanged,
      urlAfter: after ? after.url : '',
    };
  }

  /** 原生 <select> 选择：按 value 或可见文案选中（自定义下拉请用 click） */
  async function selectOption(target = {}) {
    if (!target || !target.selector) throw new Error('select_option requires selector');
    return requireActiveWebContents().executeJavaScript(buildSelectScript(target), true);
  }

  /** 取当前标签的控制台日志（环形缓冲，默认最近 50 条） */
  function getConsoleMessages(options = {}) {
    const tab = activeTab();
    if (!tab) {
      const error = new Error('no active browser tab; call browser_open first');
      error.code = 'browser-not-open';
      throw error;
    }
    const limit = Math.min(Math.max(Math.floor(Number(options.limit) || 50), 1), MAX_CONSOLE_ENTRIES);
    const wanted = typeof options.level === 'string' ? options.level.trim().toLowerCase() : '';
    let entries = Array.isArray(tab.console) ? tab.console.slice() : [];
    if (wanted && wanted !== 'all') {
      entries = entries.filter((item) => String(item.level).toLowerCase() === wanted);
    }
    const total = entries.length;
    const page = entries.slice(-limit);
    if (options.clear) tab.console = [];
    return { tabId: tab.id, total, returned: page.length, entries: page };
  }

  /** 取当前标签的网络请求（环形缓冲；filter 按 URL 子串过滤） */
  function getNetworkRequests(options = {}) {
    const tab = activeTab();
    if (!tab) {
      const error = new Error('no active browser tab; call browser_open first');
      error.code = 'browser-not-open';
      throw error;
    }
    const limit = Math.min(Math.max(Math.floor(Number(options.limit) || 50), 1), MAX_NETWORK_ENTRIES);
    const keyword = typeof options.filter === 'string' ? options.filter.trim().toLowerCase() : '';
    let entries = Array.isArray(tab.network) ? tab.network.slice() : [];
    if (keyword) {
      entries = entries.filter((item) => String(item.url).toLowerCase().includes(keyword));
    }
    const total = entries.length;
    const page = entries.slice(-limit);
    if (options.clear) tab.network = [];
    return { tabId: tab.id, total, returned: page.length, entries: page };
  }

  /** 读取被拦截的对话框记录（alert / confirm / prompt） */
  function getDialogs(options = {}) {
    const tab = activeTab();
    if (!tab) {
      const error = new Error('no active browser tab; call browser_open first');
      error.code = 'browser-not-open';
      throw error;
    }
    const limit = Math.min(Math.max(Math.floor(Number(options.limit) || 20), 1), MAX_DIALOG_ENTRIES);
    const all = Array.isArray(tab.dialogs) ? tab.dialogs.slice() : [];
    const total = all.length;
    const page = all.slice(-limit);
    if (options.clear) tab.dialogs = [];
    return { tabId: tab.id, total, returned: page.length, entries: page, policy: { ...tab.dialogPolicy } };
  }

  /**
   * 设置对话框自动应答策略。
   *
   * 默认「全部取消」（accept=false）：confirm 返回 false、prompt 返回 null，
   * 这样页面不会被一个没人点的 modal 卡住。需要走「确定」分支时设 accept=true，
   * prompt 的填入值由 promptText 决定。设置后立即同步到当前页面；
   * 下次 dom-ready 注入时也会带上同一份策略。
   */
  async function setDialogPolicy(target = {}) {
    const tab = activeTab();
    if (!tab) {
      const error = new Error('no active browser tab; call browser_open first');
      error.code = 'browser-not-open';
      throw error;
    }
    const accept = Boolean(target.accept);
    const promptText = typeof target.promptText === 'string' ? target.promptText.slice(0, 500) : '';
    tab.dialogPolicy = { accept, promptText };
    try {
      await tab.view.webContents.executeJavaScript(buildDialogHookScript(tab.dialogPolicy), true);
    } catch (error) {
      // 页面正在导航 / 已销毁：策略已存在 tab 上，下一次 dom-ready 注入时生效
    }
    return { tabId: tab.id, policy: { ...tab.dialogPolicy } };
  }

  async function type(target = {}) {
    if (!target.selector) throw new Error('type requires selector');
    return requireActiveWebContents().executeJavaScript(buildTypeScript(target), true);
  }

  async function scroll(dy) {
    const delta = toFiniteNumber(dy, 0);
    return requireActiveWebContents().executeJavaScript(buildScrollScript(delta), true);
  }

  async function waitFor(selector, timeoutMs = 8_000) {
    const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
    const script = buildWaitScript(selector);
    for (;;) {
      const found = await requireActiveWebContents().executeJavaScript(script, true);
      if (found) return true;
      if (Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  /** 把 nativeImage 收敛成回传形状：超过最长边就等比缩放 */
  function finalizeShot(image, tabId, extra = {}) {
    const size = typeof image.getSize === 'function' ? image.getSize() : { width: 0, height: 0 };
    let output = image;
    const longest = Math.max(size.width, size.height);
    if (longest > MAX_SCREENSHOT_EDGE) {
      const scale = MAX_SCREENSHOT_EDGE / longest;
      output = image.resize({
        width: Math.max(1, Math.round(size.width * scale)),
        height: Math.max(1, Math.round(size.height * scale)),
      });
    }
    const finalSize = typeof output.getSize === 'function' ? output.getSize() : size;
    return {
      format: 'png',
      width: finalSize.width,
      height: finalSize.height,
      base64: output.toPNG().toString('base64'),
      tabId,
      mode: 'viewport',
      ...extra,
    };
  }

  /**
   * 整页截图：只有 debugger 的 Page.captureScreenshot 能截到视口之外。
   *
   * capturePage 取的是 WebContentsView 的合成画面（= 屏幕上那一块），页面再长也只能拿到视口。
   * 这里 attach debugger 用 CDP 截全页，用完立刻 detach：
   *   - DevTools 已占用 debugger 时直接让路（返回 null → 调用方回退视口截图）；
   *   - 高度超过 MAX_FULLPAGE_HEIGHT 的部分截断，并在结果里标 truncated。
   */
  async function captureFullPage(tab) {
    const webContents = tab.view.webContents;
    const debuggerApi = webContents.debugger;
    if (!debuggerApi || typeof debuggerApi.sendCommand !== 'function') return null;
    if (typeof debuggerApi.isAttached === 'function' && debuggerApi.isAttached()) return null;
    let attachedHere = false;
    try {
      debuggerApi.attach('1.3');
      attachedHere = true;
      await debuggerApi.sendCommand('Page.enable').catch(() => {});
      const metrics = await debuggerApi.sendCommand('Page.getLayoutMetrics');
      const content = (metrics && (metrics.cssContentSize || metrics.contentSize)) || {};
      const width = Math.max(1, Math.ceil(Number(content.width) || 0));
      const fullHeight = Math.max(1, Math.ceil(Number(content.height) || 0));
      const height = Math.min(fullHeight, MAX_FULLPAGE_HEIGHT);
      const shot = await debuggerApi.sendCommand('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width, height, scale: 1 },
      });
      if (!shot || typeof shot.data !== 'string' || !shot.data) return null;
      return resizeBase64Png(shot.data, {
        tabId: tab.id,
        width,
        height,
        mode: 'fullPage',
        fullHeight,
        truncated: fullHeight > height,
      });
    } catch (error) {
      log(`[browser] fullPage screenshot failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    } finally {
      if (attachedHere) {
        try {
          debuggerApi.detach();
        } catch (error) {
          // detach 失败不影响结果：标签关闭时 debugger 会一并释放
        }
      }
    }
  }

  /** 缩放整页截图（CDP 只给 base64，需要 nativeImage 才能压尺寸） */
  function resizeBase64Png(base64, meta) {
    const nativeImage = loadNativeImage();
    if (!nativeImage) return { format: 'png', base64, ...meta };
    try {
      const image = nativeImage.createFromBuffer(Buffer.from(base64, 'base64'));
      const size = image.getSize();
      let output = image;
      const longest = Math.max(size.width, size.height);
      if (longest > MAX_SCREENSHOT_EDGE) {
        const scale = MAX_SCREENSHOT_EDGE / longest;
        output = image.resize({
          width: Math.max(1, Math.round(size.width * scale)),
          height: Math.max(1, Math.round(size.height * scale)),
        });
      }
      const finalSize = output.getSize();
      return {
        ...meta,
        width: finalSize.width,
        height: finalSize.height,
        base64: output.toPNG().toString('base64'),
      };
    } catch (error) {
      return { format: 'png', base64, ...meta };
    }
  }

  /**
   * 截图。三种取景：
   *   - 默认：当前视口
   *   - selector：该元素区域（先滚入视口，再按 rect 裁）
   *   - fullPage：整页（CDP captureBeyondViewport；不可用时回退视口并标 fallback）
   *
   * 只回 base64 给工具层落盘，不直接塞给模型：看图请用 vision_analysis 读返回路径。
   */
  async function screenshot(options = {}) {
    const tab = activeTab();
    if (!tab) throw new Error('no active browser tab; call browser_open first');
    if (!shouldShow(tab)) {
      // capturePage 在零尺寸视图上会拿到空白图；直接说清楚原因，避免模型把空白当页面内容
      throw new Error('browser panel is not visible; open it before taking a screenshot');
    }
    const webContents = tab.view.webContents;

    if (options.selector) {
      const located = await webContents.executeJavaScript(
        buildLocateTargetScript({ selector: options.selector }),
        true,
      );
      if (!located || located.ok === false) return located;
      if (!located.inViewport) {
        return {
          ok: false,
          reason: 'element-not-in-viewport',
          selector: located.selector,
          rect: located.rect,
          hint: '元素不在可视区域，先 browser_scroll 让它进入视口再截',
        };
      }
      const rect = {
        x: Math.max(0, located.rect.x),
        y: Math.max(0, located.rect.y),
        width: Math.max(1, located.rect.width),
        height: Math.max(1, located.rect.height),
      };
      const image = await webContents.capturePage(rect);
      return finalizeShot(image, tab.id, { mode: 'element', selector: located.selector, rect });
    }

    if (options.fullPage) {
      const full = await captureFullPage(tab);
      if (full) return full;
      const fallbackImage = await webContents.capturePage();
      return finalizeShot(fallbackImage, tab.id, {
        mode: 'viewport',
        fullPage: false,
        fallback: true,
        hint: '整页截图不可用（DevTools 占着调试器或页面异常），已回退为当前视口截图',
      });
    }

    const image = await webContents.capturePage();
    return finalizeShot(image, tab.id);
  }

  /**
   * 冻结快照：渲染层在「视图让位」（弹窗 / 下拉打开）期间用它显示静态画面。
   *
   * ⚠️ 必须先取图、再收起视图 —— 视图一旦隐藏，capturePage 只能拿到空白。
   * 取不到（页面正在导航 / 视图已销毁）时返回 null，由渲染层退化成占位，不阻断主流程。
   */
  async function freeze() {
    const tab = activeTab();
    if (!tab || !shouldShow(tab)) return null;
    try {
      const image = await tab.view.webContents.capturePage();
      const size = typeof image.getSize === 'function' ? image.getSize() : { width: 0, height: 0 };
      // 窗口/视图未真正绘制时 capturePage 会给 0×0 空图：
      // 这种“空快照”绝不能当占位图返回，否则渲染层会显示一个碎图。直接退化成 null。
      if (!size.width || !size.height) return null;
      let output = image;
      const longest = Math.max(size.width, size.height);
      if (longest > MAX_FREEZE_EDGE) {
        const scale = MAX_FREEZE_EDGE / longest;
        output = image.resize({
          width: Math.max(1, Math.round(size.width * scale)),
          height: Math.max(1, Math.round(size.height * scale)),
        });
      }
      const finalSize = typeof output.getSize === 'function' ? output.getSize() : size;
      const base64 = output.toPNG().toString('base64');
      if (!base64) return null;
      return {
        dataUrl: `data:image/png;base64,${base64}`,
        width: finalSize.width,
        height: finalSize.height,
        tabId: tab.id,
      };
    } catch (err) {
      return null;
    }
  }

  /** 导航到地址：没有标签就新建（地址栏首次输入的自然行为） */
  async function navigate(rawUrl) {
    const tab = activeTab();
    if (!tab) return openTab(rawUrl);
    return loadUrl(tab, rawUrl);
  }

  function back() {
    const tab = activeTab();
    if (tab) goBack(tab.view.webContents);
    return getState();
  }

  function forward() {
    const tab = activeTab();
    if (tab) goForward(tab.view.webContents);
    return getState();
  }

  function reload() {
    const tab = activeTab();
    if (tab) tab.view.webContents.reload();
    return getState();
  }

  /**
   * 关闭全部标签（标签条的「关闭全部标签」/ 面板收起后点显式销毁）。
   *
   * 与 close() 的区别：**不退订 session 网络钩子**。钩子整 panel 只挂一份
   * （session 上只能挂一个），订阅/退订是 panel 级生命周期，不该跟着「关标签」抖动；
   * ensureNetworkHook 虽然能在下次建标签时重挂，但白退一次没有收益，
   * 语义上也该留给 close() 在 panel 彻底退出时处理。
   */
  function closeAll() {
    for (const id of [...tabs.keys()]) closeTab(id);
    return getState();
  }

  /** 关闭全部标签并退订 session 钩子（浏览器窗口彻底退出 / 程序退出时用） */
  function close() {
    closeAll();
    // 退订 session 钩子：否则 Set 里会攒着已关闭 panel 的回调（弱引用 session 不解泄漏，但回调会一直跑）
    if (networkUnsubscribe) {
      networkUnsubscribe();
      networkUnsubscribe = null;
    }
    return getState();
  }

  function listTabs() {
    return [...tabs.values()].map(tabSnapshot);
  }

  function getBounds() {
    return { ...contentBounds };
  }

  return {
    /**
     * 切换 AI 读取授权。
     * 开启时补采一次当前活动页：用户在此之前已经打开的页面不会有 did-finish-load 事件了。
     */
    setAiRead(enabled) {
      aiReadEnabled = enabled === true;
      if (aiReadEnabled) {
        // 开启时补采：之前已打开的页面不会再有 did-finish-load
        const tab = activeTab();
        if (tab) void collectTabMeta(tab);
      } else {
        // 关闭时清空已采元信息：否则下次开启会先看到上一页残留的旧体量
        for (const tab of tabs.values()) {
          tab.chars = null;
          tab.headings = [];
        }
        emitState();
      }
      return { enabled: aiReadEnabled };
    },
    // 标签
    openTab,
    closeTab,
    activateTab,
    listTabs,
    getActiveTabId: () => activeTabId,
    // 窗口 / 会话
    open,
    close,
    closeAll,
    navigate,
    reload,
    back,
    forward,
    setBounds,
    getBounds,
    setHostWindow,
    getState,
    /**
     * 浏览器是否「开着」：除了有标签，还要求渲染层最近一次上报是可见的。
     * 关闭面板只隐藏视图、不销毁标签，所以必须把可见性算进来，
     * 否则用户以为关掉了，agent 还能读到页面（与感知条的可见性判据对齐）。
     */
    isOpen: () => tabs.size > 0 && (!boundsReported || contentBounds.visible),
    // 激活标签上的操作原语
    evaluate,
    getText,
    snapshot,
    readPageBlocks,
    click,
    hover,
    pressKey,
    selectOption,
    type,
    scroll,
    waitFor,
    screenshot,
    freeze,
    // 诊断（只读）/ 对话框
    getConsoleMessages,
    getNetworkRequests,
    getDialogs,
    setDialogPolicy,
  };
}

module.exports = {
  BROWSER_STATE_CHANNEL,
  BROWSER_SHOW_CHANNEL,
  BROWSER_COMMAND_CHANNEL,
  DEFAULT_HOME_URL,
  DEFAULT_PARTITION,
  MAX_TEXT_LENGTH,
  MAX_SNAPSHOT_ELEMENTS,
  MAX_SNAPSHOT_ELEMENTS_LIMIT,
  MAX_CLICK_CANDIDATES,
  CLICK_SETTLE_MS,
  MAX_SCRIPT_LENGTH,
  MAX_SCREENSHOT_EDGE,
  MAX_TABS,
  isSafeUrl,
  isDirectNavigationUrl,
  isLocalFileUrl,
  toLocalFileUrl,
  normalizeUrl,
  clampBounds,
  truncateText,
  normalizeSnapshotOptions,
  buildSnapshotScript,
  buildClickScript,
  buildTypeScript,
  buildScrollScript,
  buildWaitScript,
  buildLocateTargetScript,
  buildSelectScript,
  buildDialogHookScript,
  buildFocusScript,
  splitFrameSelector,
  frameOrigin,
  parseDialogRecord,
  parseKeySpec,
  normalizeConsoleArgs,
  normalizeNetworkEntry,
  sanitizeEvaluateResult,
  subscribeSessionNetwork,
  MAX_CONSOLE_ENTRIES,
  MAX_NETWORK_ENTRIES,
  MAX_DIALOG_ENTRIES,
  MAX_FULLPAGE_HEIGHT,
  DIALOG_MARKER,
  // 文案定位的纯函数（导出供单测直接调用）
  normalizeLabel,
  compactLabel,
  textMatchRank,
  pickTextCandidate,
  createBrowserPanel,
};
