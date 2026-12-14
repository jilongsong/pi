/**
 * browser-panel（多标签浏览器内核）测试
 *
 * 覆盖：
 *   - normalizeUrl / clampBounds / truncateText：纯函数边界
 *   - 标签生命周期：open 新建标签、再传地址开新标签、空白地址不新建
 *   - 布局：只有「激活 + 可见 + 有真实页面」的标签拿到内容区矩形，其余收敛 0 尺寸
 *   - 标签操作：openTab / closeTab（含关掉激活标签后的切换）/ activateTab
 *   - 状态广播：tabs 列表、favicon、loading 都能推到渲染进程
 *   - 操作原语作用于激活标签；不可见时截图给出明确错误
 *
 * 使用 vitest globals（describe/it/expect 无需 import）。Electron 不可用，
 * 这里用假 WebContentsView 驱动内核逻辑。
 */
'use strict';

const {
  DEFAULT_HOME_URL,
  MAX_TABS,
  normalizeUrl,
  isDirectNavigationUrl,
  isLocalFileUrl,
  toLocalFileUrl,
  clampBounds,
  truncateText,
  buildClickScript,
  buildTypeScript,
  buildSnapshotScript,
  buildLocateTargetScript,
  buildSelectScript,
  buildDialogHookScript,
  buildFocusScript,
  splitFrameSelector,
  parseDialogRecord,
  DIALOG_MARKER,
  MAX_FULLPAGE_HEIGHT,
  parseKeySpec,
  normalizeConsoleArgs,
  normalizeNetworkEntry,
  sanitizeEvaluateResult,
  normalizeSnapshotOptions,
  normalizeLabel,
  compactLabel,
  textMatchRank,
  pickTextCandidate,
  createBrowserPanel,
} = require('../src/main/browser-panel.cjs');

/** 给假 webContents 分配唯一 id：网络采集靠 webContentsId 认领请求 */
let fakeWebContentsSeq = 1;

function createFakeWebContents() {
  const listeners = new Map();
  const webContents = {
    id: fakeWebContentsSeq++,
    inputEvents: [],
    focused: false,
    sendInputEvent(event) {
      this.inputEvents.push(event);
    },
    focus() {
      this.focused = true;
    },
    _url: '',
    _title: '',
    destroyed: false,
    lastScript: '',
    scriptResult: null,
    /** 按调用顺序依次返回的脚本结果（用于 click 的指纹/点击多次 executeJavaScript） */
    scriptQueue: [],
    reloaded: false,
    loadCalls: [],
    isDestroyed() {
      return this.destroyed;
    },
    getURL() {
      return this._url;
    },
    getTitle() {
      return this._title;
    },
    setWindowOpenHandler(handler) {
      this.windowOpenHandler = handler;
    },
    on(event, handler) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(handler);
    },
    emit(event, ...args) {
      for (const handler of listeners.get(event) ?? []) {
        const evt = {
          prevented: false,
          preventDefault() {
            this.prevented = true;
          },
        };
        handler(evt, ...args);
        // 记录最后一次事件对象：测试据此判断 preventDefault 有没有被调用
        this.lastEvent = evt;
      }
    },
    async loadURL(url) {
      this.loadCalls.push(url);
      this._url = url;
      this.emit('did-navigate', url);
    },
    async executeJavaScript(script) {
      this.lastScript = script;
      if (this.scriptQueue.length) return this.scriptQueue.shift();
      return this.scriptResult;
    },
    navigationHistory: {
      canGoBack: () => true,
      canGoForward: () => false,
      goBack() {
        webContents.backCalled = true;
      },
      goForward() {},
    },
    reload() {
      this.reloaded = true;
    },
    close() {
      this.destroyed = true;
    },
    async capturePage(rect) {
      // 记录裁剪参数：element 截图要断言 rect 传对了
      this.captureRect = rect ?? null;
      this.captureCount = (this.captureCount ?? 0) + 1;
      return {
        getSize: () => ({ width: 320, height: 200 }),
        resize() {
          return this;
        },
        toPNG: () => Buffer.from('fake-png'),
      };
    },
  };
  // 假 session：webRequest 按事件只存一个 handler（与 Electron 真实约束一致），
  // 并提供 __completed/__error 供测试手动触发
  webContents.session = {
    webRequest: {
      onCompleted(handler) {
        webContents.__completedHandler = handler;
      },
      onErrorOccurred(handler) {
        webContents.__errorHandler = handler;
      },
      __completed(details) {
        if (webContents.__completedHandler) webContents.__completedHandler(details);
      },
      __error(details) {
        if (webContents.__errorHandler) webContents.__errorHandler(details);
      },
    },
  };
  return webContents;
}

function createFakeViewCtor() {
  const instances = [];
  class FakeWebContentsView {
    constructor(options) {
      this.options = options;
      this.webContents = createFakeWebContents();
      this.bounds = { x: 0, y: 0, width: 0, height: 0 };
      instances.push(this);
    }
    setBounds(bounds) {
      this.bounds = bounds;
    }
  }
  return { FakeWebContentsView, instances };
}

describe('normalizeUrl', () => {
  it('给裸域名补 https', () => {
    expect(normalizeUrl('example.com')).toBe('https://example.com');
    expect(normalizeUrl('  www.example.com/a?b=1  ')).toBe('https://www.example.com/a?b=1');
  });

  it('保留已有 http/https 协议', () => {
    expect(normalizeUrl('http://intranet.local:8080/x')).toBe('http://intranet.local:8080/x');
    expect(normalizeUrl('https://a.com')).toBe('https://a.com');
  });

  it('本机 / 内网 / 显式端口补 http（补 https 只会撞证书错误）', () => {
    expect(normalizeUrl('127.0.0.1')).toBe('http://127.0.0.1');
    expect(normalizeUrl('127.0.0.1:3003/api?x=1')).toBe('http://127.0.0.1:3003/api?x=1');
    expect(normalizeUrl('localhost:3003')).toBe('http://localhost:3003');
    expect(normalizeUrl('192.168.1.10:8080')).toBe('http://192.168.1.10:8080');
    expect(normalizeUrl('[::1]:3003')).toBe('http://[::1]:3003');
    // 裸 IPv6 要补方括号，否则 new URL 把它当端口
    expect(normalizeUrl('::1')).toBe('http://[::1]');
    expect(normalizeUrl('fe80::1/a')).toBe('http://[fe80::1]/a');
    expect(normalizeUrl('example.com:8080')).toBe('http://example.com:8080');
    // 内网域名后缀与带下划线的主机名
    expect(normalizeUrl('nas.local')).toBe('http://nas.local');
    expect(normalizeUrl('nas.local:8080/share')).toBe('http://nas.local:8080/share');
    expect(normalizeUrl('my_host:8080')).toBe('http://my_host:8080');
    // IDN 域名配端口：与渲染层 DOMAIN_HOST 同口径
    expect(normalizeUrl('百度.com:8080')).toBe('http://百度.com:8080');
    // 443 只能是 https，补 http 必失败
    expect(normalizeUrl('example.com:443')).toBe('https://example.com:443');
    // 无端口的域名仍走 https
    expect(normalizeUrl('example.com')).toBe('https://example.com');
  });

  it('拒绝危险或非浏览器 scheme', () => {
    expect(normalizeUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeUrl('file:///C:/Windows/win.ini')).toBeNull();
    expect(normalizeUrl('data:text/html,<h1>x</h1>')).toBeNull();
  });

  it('直连导航（allowFile）把本地绝对路径规范成 file://', () => {
    // 盘符路径：正斜杠 / 反斜杠 / 重复斜杠都要收
    expect(normalizeUrl('E:/out/a.html', { allowFile: true })).toBe('file:///E:/out/a.html');
    expect(normalizeUrl('E:\\out\\a b.html', { allowFile: true })).toBe('file:///E:/out/a%20b.html');
    expect(normalizeUrl('E://out//a.html', { allowFile: true })).toBe('file:///E:/out/a.html');
    // 已经是 file:// URL 时原样返回
    expect(normalizeUrl('file:///E:/out/a.html', { allowFile: true })).toBe('file:///E:/out/a.html');
    // UNC 与 POSIX
    expect(normalizeUrl('\\\\nas\\share\\a.html', { allowFile: true })).toBe('file://nas/share/a.html');
    expect(normalizeUrl('/Users/me/a.html', { allowFile: true })).toBe('file:///Users/me/a.html');
  });

  it('严格模式不把盘符路径伪造成 https 地址', () => {
    expect(normalizeUrl('E:/out/a.html')).toBeNull();
    expect(normalizeUrl('file:///E:/out/a.html')).toBeNull();
    // 单个斜杠开头不在可信本地路径名单里：不猜，交调用方兜底
    expect(normalizeUrl('/help')).toBeNull();
  });

  it('protocol-relative 地址不算 UNC，仍走 https', () => {
    expect(normalizeUrl('//example.com/a', { allowFile: true })).toBe('https://example.com/a');
    expect(normalizeUrl('//example.com/a')).toBe('https://example.com/a');
    // 不带点的机器名才当 UNC
    expect(normalizeUrl('//nas/share/a.html', { allowFile: true })).toBe('file://nas/share/a.html');
  });

  it('本地文件辅助判定：根路径不算具体文件', () => {
    expect(isDirectNavigationUrl('file:///E:/a.html')).toBe(true);
    expect(isDirectNavigationUrl('javascript:alert(1)')).toBe(false);
    expect(isLocalFileUrl('file:///')).toBe(false);
    expect(isLocalFileUrl('https://a.com')).toBe(false);
    expect(toLocalFileUrl('E:\\out\\a.html')).toBe('file:///E:/out/a.html');
    expect(toLocalFileUrl('example.com')).toBeNull();
  });

  it('空输入返回 null（由调用方兜底默认首页）', () => {
    expect(normalizeUrl('')).toBeNull();
    expect(normalizeUrl('   ')).toBeNull();
    expect(normalizeUrl(null)).toBeNull();
  });

  it('放行 about:blank', () => {
    expect(normalizeUrl('about:blank')).toBe('about:blank');
  });
});

describe('clampBounds', () => {
  it('正常矩形原样返回并标记可见', () => {
    expect(clampBounds({ x: 10, y: 20, width: 300, height: 400, visible: true }, { width: 1200, height: 900 })).toEqual({
      x: 10,
      y: 20,
      width: 300,
      height: 400,
      visible: true,
    });
  });

  it('负数收敛到 0，越界收敛到容器内', () => {
    const rect = clampBounds({ x: -5, y: -1, width: 5000, height: 5000, visible: true }, { width: 800, height: 600 });
    expect(rect.x).toBe(0);
    expect(rect.y).toBe(0);
    expect(rect.width).toBe(800);
    expect(rect.height).toBe(600);
  });

  it('visible 为 false 时收敛成 0 尺寸（让出下层页面）', () => {
    const rect = clampBounds({ x: 10, y: 10, width: 300, height: 300, visible: false }, { width: 800, height: 600 });
    expect(rect.width).toBe(0);
    expect(rect.height).toBe(0);
    expect(rect.visible).toBe(false);
  });

  it('宽或高为 0 时不算可见', () => {
    expect(clampBounds({ x: 0, y: 0, width: 0, height: 300, visible: true }).visible).toBe(false);
  });
});

describe('truncateText', () => {
  it('未超长原样返回', () => {
    expect(truncateText('hello', 100)).toBe('hello');
  });

  it('超长保留头尾并标注截断字数', () => {
    const text = 'a'.repeat(100);
    const out = truncateText(text, 40);
    expect(out).toContain('已截断 60 字');
    expect(out.startsWith('a')).toBe(true);
    expect(out.endsWith('a')).toBe(true);
  });

  it('非字符串入参不抛错', () => {
    expect(truncateText(null, 10)).toBe('');
    expect(truncateText(undefined, 10)).toBe('');
  });
});

describe('注入脚本契约', () => {
  it('click 脚本带上选择器与文案，且做 JSON 转义', () => {
    const script = buildClickScript({ selector: '#submit', text: '登录' });
    expect(script).toContain('"#submit"');
    expect(script).toContain('"登录"');
    expect(script).toContain('querySelector');
  });

  it('type 脚本走原生 value setter 并派发 input/change（受控组件必需）', () => {
    const script = buildTypeScript({ selector: '#q', text: 'si-octo', submit: true });
    expect(script).toContain('Object.getOwnPropertyDescriptor');
    expect(script).toContain("new Event('input'");
    expect(script).toContain('requestSubmit');
  });

  it('snapshot 脚本限制元素数量并生成 CSS 路径选择器', () => {
    const script = buildSnapshotScript(30);
    expect(script).toContain('limit = 30');
    expect(script).toContain('CSS.escape');
    expect(script).toContain('innerText');
  });

  it('snapshot 第二轮把 cursor:pointer 的非语义控件也纳入清单（SPA 标签页）', () => {
    const script = buildSnapshotScript(30);
    expect(script).toContain("style.cursor !== 'pointer'");
    expect(script).toContain("'body *'");
    expect(script).toContain('[role=tab]');
  });
});

describe('文案定位纯函数', () => {
  it('归一化抹掉零宽字符与全角/不换行空格', () => {
    expect(normalizeLabel(' 英雄\u3000联盟\u00a0')).toBe('英雄 联盟');
    expect(normalizeLabel('英雄\u200b联盟')).toBe('英雄联盟');
    expect(normalizeLabel(null)).toBe('');
  });

  it('compactLabel 忽略全部空白与大小写', () => {
    expect(compactLabel('登 录')).toBe('登录');
    expect(compactLabel('LOG IN')).toBe('login');
  });

  it('匹配等级：相等 > 去空白相等 > 前缀 > 包含，不匹配为 -1', () => {
    expect(textMatchRank('英雄联盟', '英雄联盟')).toBe(0);
    expect(textMatchRank('英 雄 联 盟', '英雄联盟')).toBe(1);
    expect(textMatchRank('英雄联盟赛事', '英雄联盟')).toBe(2);
    expect(textMatchRank('2026英雄联盟全球总决赛', '英雄联盟')).toBe(3);
    expect(textMatchRank('英-雄联盟', '英雄联盟')).toBe(-1);
    expect(textMatchRank('', '英雄联盟')).toBe(-1);
  });

  it('pickTextCandidate 优先更深更小的叶子，nth 取第 n 个，越界返回 null', () => {
    const candidates = [
      { id: 'container', rank: 0, depth: 2, area: 900, order: 0 },
      { id: 'leaf', rank: 0, depth: 5, area: 90, order: 1 },
      { id: 'other', rank: 3, depth: 6, area: 10, order: 2 },
    ];
    expect(pickTextCandidate(candidates, 1)).toMatchObject({ picked: candidates[1], count: 3 });
    expect(pickTextCandidate(candidates, 2)).toMatchObject({ picked: candidates[0], count: 3 });
    expect(pickTextCandidate(candidates, 9)).toMatchObject({ picked: null, count: 3 });
    expect(pickTextCandidate([], 1)).toEqual({ picked: null, count: 0, ranked: [] });
    // ranked 是按优先级排好的完整列表：调用方靠它回传「另外几个长什么样」
    expect(pickTextCandidate(candidates, 1).ranked.map((item) => item.id)).toEqual([
      'leaf',
      'container',
      'other',
    ]);
  });
});

describe('snapshot 分页与视口过滤', () => {
  it('limit/offset 归一化：默认值、上限、负数归零、数字简写兼容', () => {
    expect(normalizeSnapshotOptions()).toEqual({ limit: 120, offset: 0, viewportOnly: false });
    // 兼容老调用 buildSnapshotScript(30)
    expect(normalizeSnapshotOptions(30)).toEqual({ limit: 30, offset: 0, viewportOnly: false });
    // 硬上界：模型再贪心也不能把上下文撑爆
    expect(normalizeSnapshotOptions({ limit: 9999 })).toMatchObject({ limit: 300 });
    expect(normalizeSnapshotOptions({ limit: 0, offset: -5 })).toEqual({
      limit: 120,
      offset: 0,
      viewportOnly: false,
    });
    expect(normalizeSnapshotOptions({ limit: 10, offset: 20, viewportOnly: true })).toEqual({
      limit: 10,
      offset: 20,
      viewportOnly: true,
    });
  });

  it('注入脚本把 limit/offset/视口开关/收集上限都写进去，并回传翻页游标', () => {
    const script = buildSnapshotScript({ limit: 2, offset: 3, viewportOnly: true });

    expect(script).toContain('const limit = 2;');
    expect(script).toContain('const offset = 3;');
    // 收集上限 = offset + limit：多收没有意义
    expect(script).toContain('const cap = 5;');
    expect(script).toContain('const viewportOnly = true;');
    expect(script).toContain('nextOffset');
  });
});

/**
 * 文案定位的行为验证：把注入脚本真的跑起来（假 DOM，不需要 jsdom）。
 *
 * 这条用例存在的理由：改动前 click 的文案候选集是写死的 a/button/input/label，
 * B站赛事中心那种 `<span class="tab-item">英雄联盟</span>` 永远点不到。
 * 只看字符串包含关系测不出这种东西，必须让它真的选一次元素。
 */
describe('browser_click 文案定位（假 DOM 实测）', () => {
  function textNode(value) {
    return { nodeType: 3, nodeValue: value };
  }

  function makeEl(tag, options = {}) {
    const node = {
      nodeType: 1, // 元素节点（真实 DOM 里是 1；少了它遍历会把元素当文本跳过）
      tagName: tag.toUpperCase(),
      childNodes: [],
      parentElement: null,
      attrs: options.attrs || {},
      style: options.style || { display: 'block', visibility: 'visible', cursor: 'auto' },
      rect: options.rect || { width: 80, height: 20 },
      innerText: options.text || '',
      value: options.value || '',
      clickCount: 0,
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(node.attrs, name) ? node.attrs[name] : null;
      },
      getBoundingClientRect() {
        return node.rect;
      },
      scrollIntoView() {},
      click() {
        node.clickCount += 1;
      },
      /** 只实现脚本用到的那几种查询："*" / "body *" 返回全部后代元素；其余给空集 */
      querySelectorAll(selector) {
        const descendants = [];
        const walk = (current) => {
          for (const child of current.childNodes) {
            if (child.nodeType !== 1) continue;
            descendants.push(child);
            walk(child);
          }
        };
        walk(node);
        if (selector === '*' || selector === 'body *') return descendants;
        return [];
      },
      append(child) {
        node.childNodes.push(child);
        child.parentElement = node;
        return child;
      },
      appendText(value) {
        node.childNodes.push(textNode(value));
        return node;
      },
    };
    return node;
  }

  /** 造一个最小页面：body 下挂 children，元素自带 querySelectorAll（见 makeEl） */
  function buildPage(children) {
    const body = makeEl('body', { rect: { width: 1200, height: 800 } });
    for (const child of children) body.append(child);
    const document = {
      body,
      documentElement: body,
      querySelectorAll() {
        return [];
      },
    };
    return { document };
  }

  function runClickScript(page, target) {
    const script = buildClickScript(target);
    const window = { getComputedStyle: (node) => node.style };
    // 注意：脚本以换行 + "(() => {...})()" 开头，这里必须用括号包起来，
    // 否则 `return` 后跟换行会被 ASI 断句，整个表达式变成 undefined。
    const runner = new Function('document', 'window', 'MouseEvent', `return (\n${script}\n);`);
    return runner(page.document, window, function FakeMouseEvent() {});
  }

  function tabStrip() {
    return ['主站', '赛事中心', '英雄联盟', '王者荣耀', 'CSGO', '第五人格', '无畏契约', 'DOTA2'].map((label) =>
      makeEl('span', { text: label }).appendText(label),
    );
  }

  it('裸 <span> 做的 SPA 标签页可以按文案点中（回归用例）', () => {
    const tabs = tabStrip();
    const page = buildPage(tabs);

    const result = runClickScript(page, { text: '英雄联盟' });

    expect(result).toMatchObject({ ok: true, tag: 'span', text: '英雄联盟' });
    expect(tabs[2].clickCount).toBe(1);
    expect(tabs.reduce((sum, tab) => sum + tab.clickCount, 0)).toBe(1);
  });

  it('同名元素用 nth 点第 n 个，并回传匹配总数', () => {
    const buttons = [1, 2, 3].map(() => makeEl('div', { text: '查看详情' }).appendText('查看详情'));
    const page = buildPage(buttons);

    const result = runClickScript(page, { text: '查看详情', nth: 2 });

    expect(result).toMatchObject({ ok: true, matched: 3, nth: 2 });
    expect(buttons[1].clickCount).toBe(1);
    expect(buttons[0].clickCount + buttons[2].clickCount).toBe(0);
  });

  it('nth 越界时明确报 nth-out-of-range，并把候选片段一起带回来', () => {
    const page = buildPage([1, 2].map(() => makeEl('span', { text: '订阅' }).appendText('订阅')));

    const result = runClickScript(page, { text: '订阅', nth: 9 });

    expect(result).toMatchObject({ ok: false, reason: 'nth-out-of-range', count: 2 });
    expect(result.candidates.map((item) => item.text)).toEqual(['订阅', '订阅']);
  });

  it('同名元素多于一个时回传候选片段（带 selector），而不是只说「有 N 个」', () => {
    const buttons = ['编辑', '编辑', '编辑'].map((label) => makeEl('div', { text: label }).appendText(label));
    const page = buildPage(buttons);

    const result = runClickScript(page, { text: '编辑', nth: 1 });

    expect(result.matched).toBe(3);
    expect(result.candidates).toHaveLength(3);
    expect(result.candidates[0]).toMatchObject({ n: 1, tag: 'div', text: '编辑' });
    // selector 非空：模型可以直接拿它精确复点，不必再猜 nth
    expect(result.candidates[0].selector).toContain('div');
  });

  it('只有唯一匹配时不回传候选（避免无谓的体积）', () => {
    const page = buildPage([makeEl('span', { text: '播放' }).appendText('播放')]);

    const result = runClickScript(page, { text: '播放' });

    expect(result.ok).toBe(true);
    expect(result.candidates).toBeUndefined();
  });

  it('父容器与叶子文案相同时点叶子（更深的那个），不误点整块容器', () => {
    const leaf = makeEl('span', { text: '英雄联盟' }).appendText('英雄联盟');
    const container = makeEl('div');
    container.appendText('英雄联盟');
    container.append(leaf);
    const page = buildPage([container]);

    const result = runClickScript(page, { text: '英雄联盟' });

    expect(result.ok).toBe(true);
    expect(leaf.clickCount).toBe(1);
    expect(container.clickCount).toBe(0);
  });

  it('文案归一化后仍能命中（全角空格 / 拆字排版）', () => {
    const button = makeEl('button', { text: '登 录' }).appendText('登　录');
    const page = buildPage([button]);

    expect(runClickScript(page, { text: '登录' }).ok).toBe(true);
    expect(button.clickCount).toBe(1);
  });

  it('不可见元素与不存在的文案都规规矩矩报 text-not-found', () => {
    const hidden = makeEl('span', {
      text: '登录',
      rect: { width: 0, height: 0 },
      style: { display: 'none', visibility: 'visible', cursor: 'auto' },
    }).appendText('登录');
    const page = buildPage([hidden]);

    expect(runClickScript(page, { text: '登录' })).toEqual({ ok: false, reason: 'text-not-found', count: 0 });
    expect(runClickScript(page, { text: '英雄联盟' })).toEqual({ ok: false, reason: 'text-not-found', count: 0 });
    expect(hidden.clickCount).toBe(0);
  });

  it('注入脚本语法合法（可被 new Function 解析）', () => {
    expect(() => new Function(`return (\n${buildClickScript({ text: '登录', nth: 3 })}\n);`)).not.toThrow();
  });
});

describe('createBrowserPanel · 标签生命周期', () => {
  function setup() {
    const { FakeWebContentsView, instances } = createFakeViewCtor();
    const states = [];
    const showRequests = [];
    const panel = createBrowserPanel({
      WebContentsView: FakeWebContentsView,
      onState: (state) => states.push(state),
      onShowRequest: (payload) => showRequests.push(payload),
      log: () => {},
    });
    return { panel, instances, states, showRequests };
  }

  it('open 新建第一个标签并导航', async () => {
    const { panel, instances, showRequests } = setup();
    const state = await panel.open('example.com');

    expect(showRequests).toEqual([{ url: 'https://example.com' }]);
    expect(instances).toHaveLength(1);
    expect(instances[0].webContents.getURL()).toBe('https://example.com');
    expect(state.tabCount).toBe(1);
    expect(state.tabs[0]).toMatchObject({ url: 'https://example.com', active: true });
  });

  it('open 空地址时首个标签落到默认首页', async () => {
    const { panel, instances } = setup();
    await panel.open('');
    expect(instances[0].webContents.getURL()).toBe(DEFAULT_HOME_URL);
  });

  it('已有标签时再 open 一个新地址会开新标签（Chrome 行为，不顶掉原页）', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const state = await panel.open('example.org');

    expect(instances).toHaveLength(2);
    expect(instances[0].webContents.getURL()).toBe('https://example.com');
    expect(instances[1].webContents.getURL()).toBe('https://example.org');
    expect(state.tabCount).toBe(2);
    expect(state.tabs.filter((tab) => tab.active)).toHaveLength(1);
    expect(state.activeTabId).toBe(state.tabs[1].id);
  });

  it('已有标签时不传地址只显示窗口，不新建标签', async () => {
    const { panel, instances, showRequests } = setup();
    await panel.open('example.com');
    const before = instances.length;
    await panel.open();
    expect(instances).toHaveLength(before);
    expect(showRequests).toHaveLength(2);
  });

  it('openTab 可以开一个空白新标签页（url 为空、视图不占位）', async () => {
    const { panel } = setup();
    panel.setBounds({ x: 0, y: 100, width: 900, height: 700, visible: true }, { width: 1200, height: 900 });
    const state = await panel.openTab();

    expect(state.tabCount).toBe(1);
    expect(state.tabs[0].url).toBe('');
    // 空白新标签页由渲染进程画，视图必须让位
    expect(state.visible).toBe(false);
  });

  it('标签数达到上限后拒绝继续新建', async () => {
    const { panel } = setup();
    for (let i = 0; i < MAX_TABS; i += 1) {
      await panel.openTab();
    }
    await expect(panel.openTab()).rejects.toThrow(/too many browser tabs/);
  });
});

describe('createBrowserPanel · 布局与激活', () => {
  function setup() {
    const { FakeWebContentsView, instances } = createFakeViewCtor();
    const panel = createBrowserPanel({ WebContentsView: FakeWebContentsView, log: () => {} });
    return { panel, instances };
  }

  it('标签快照带页面元信息字段（chars/headings）', async () => {
    // 防回归：这两个字段必须随广播下发，否则 collectTabMeta 采了也没人看得到，
    // 对话侧感知条会永远显示「体量未知」。
    const { panel } = setup();
    await panel.open('example.com');
    const tab = panel.getState().tabs[0];
    expect(tab).toHaveProperty('chars', null);
    expect(tab).toHaveProperty('headings');
    expect(tab.headings).toEqual([]);
  });

  it('面板收起（上报 visible:false）后 isOpen 仍为 true，标签与能力保留', async () => {
    // 折叠只是布局状态：视图收敛成 0 尺寸，但页面和 webContents 仍然活着。
    const { panel } = setup();
    await panel.open('example.com');
    panel.setBounds(
      { x: 0, y: 100, width: 900, height: 700, visible: true },
      { width: 1200, height: 900 },
    );
    expect(panel.isOpen()).toBe(true);

    // 渲染层点关闭时上报的就是这个隐藏矩形（与 BROWSER_HIDDEN_RECT 同形）
    panel.setBounds(
      { x: 0, y: 0, width: 0, height: 0, visible: false },
      { width: 1200, height: 900 },
    );
    expect(panel.isOpen()).toBe(true);
    expect(panel.getState().tabCount).toBe(1);
  });

  it('从未上报过 bounds 时不把「还没布局」当成收起', async () => {
    // 否则 browser_open 到首次 setBounds 之间那一帧会被误判成 409
    const { panel } = setup();
    await panel.open('example.com');
    expect(panel.isOpen()).toBe(true);
  });

  it('只有激活标签拿到内容区矩形，其余标签收敛 0 尺寸', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    await panel.open('example.org');
    panel.setBounds({ x: 0, y: 100, width: 900, height: 700, visible: true }, { width: 1200, height: 900 });

    expect(instances[0].bounds).toEqual({ x: 0, y: 0, width: 0, height: 0 });
    expect(instances[1].bounds).toEqual({ x: 0, y: 100, width: 900, height: 700 });
  });

  it('切换标签后尺寸随之转移', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const first = panel.getState().tabs[0].id;
    await panel.open('example.org');
    panel.setBounds({ x: 0, y: 100, width: 900, height: 700, visible: true }, { width: 1200, height: 900 });

    panel.activateTab(first);

    expect(instances[0].bounds).toEqual({ x: 0, y: 100, width: 900, height: 700 });
    expect(instances[1].bounds).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });

  it('内容区不可见时所有标签都收敛成 0 尺寸', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    panel.setBounds({ x: 0, y: 100, width: 900, height: 700, visible: false }, { width: 1200, height: 900 });
    expect(instances[0].bounds).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });
});

describe('createBrowserPanel · 关闭标签', () => {
  function setup() {
    const { FakeWebContentsView, instances } = createFakeViewCtor();
    const panel = createBrowserPanel({ WebContentsView: FakeWebContentsView, log: () => {} });
    return { panel, instances };
  }

  it('关掉激活标签后切到右边那个，并销毁原视图', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    await panel.open('example.org');
    await panel.openTab();
    const ids = panel.getState().tabs.map((tab) => tab.id);

    const state = panel.closeTab(ids[1]);

    expect(state.tabCount).toBe(2);
    expect(instances[1].webContents.destroyed).toBe(true);
    expect(state.activeTabId).toBe(ids[2]);
  });

  it('全部关闭后 isOpen 为 false、状态回到空', async () => {
    const { panel } = setup();
    await panel.open('example.com');
    const state = panel.close();
    expect(state.open).toBe(false);
    expect(state.tabCount).toBe(0);
    expect(panel.isOpen()).toBe(false);
  });

  it('closeAll 关掉全部标签且销毁视图，之后还能继续开标签', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    await panel.open('example.org');

    const state = panel.closeAll();

    expect(state.open).toBe(false);
    expect(state.tabCount).toBe(0);
    expect(instances.every((view) => view.webContents.destroyed)).toBe(true);
    // 与 close() 的分工：closeAll 不动 session 网络钩子（panel 没退出），
    // 所以紧接着再开标签是正常路径，不是「关了窗口又借尸还魂」
    expect(panel.isOpen()).toBe(false);
    await panel.openTab('example.net');
    expect(panel.getState().tabCount).toBe(1);
  });
});

describe('createBrowserPanel · 操作与状态', () => {
  function setup() {
    const { FakeWebContentsView, instances } = createFakeViewCtor();
    const states = [];
    const panel = createBrowserPanel({
      WebContentsView: FakeWebContentsView,
      onState: (state) => states.push(state),
      log: () => {},
    });
    return { panel, instances, states };
  }

  it('navigate 作用于激活标签，不新开标签', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    await panel.navigate('example.org');
    expect(instances).toHaveLength(1);
    expect(instances[0].webContents.getURL()).toBe('https://example.org');
  });

  it('危险 scheme 不会写入视图地址', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const state = await panel.navigate('javascript:alert(1)');
    expect(instances[0].webContents.getURL()).toBe('https://example.com');
    expect(state.error).toMatchObject({ code: 'invalid-url' });
  });

  it('截图在内容区不可见时给出明确错误', async () => {
    const { panel } = setup();
    await panel.open('example.com');
    await expect(panel.screenshot()).rejects.toThrow(/not visible/);
  });

  it('可见时截图返回 png base64 与标签 id', async () => {
    const { panel } = setup();
    await panel.open('example.com');
    panel.setBounds({ x: 0, y: 0, width: 320, height: 200, visible: true }, { width: 1000, height: 800 });
    const shot = await panel.screenshot();
    expect(shot.format).toBe('png');
    expect(shot.base64).toBe(Buffer.from('fake-png').toString('base64'));
    expect(shot.tabId).toBe(panel.getState().tabs[0].id);
  });

  it('click 点后取指纹：导航时如实回报 pageChanged/navigated/urlAfter', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc._url = 'https://example.com';
    // 依次返回：点前指纹 → 点击结果 → 点后指纹（地址变了）
    wc.scriptQueue = [
      { url: 'https://example.com', title: '首页', nodes: 10 },
      { ok: true, tag: 'a', text: '下一页' },
      { url: 'https://example.com/page2', title: '第二页', nodes: 12 },
    ];

    const result = await panel.click({ text: '下一页' });

    expect(result).toMatchObject({
      ok: true,
      verified: true,
      pageChanged: true,
      navigated: true,
      urlBefore: 'https://example.com',
      urlAfter: 'https://example.com/page2',
    });
  });

  it('click 点后页面没变化时 pageChanged=false（不把「点到了」当「成功了」）', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc.scriptQueue = [
      { url: 'https://example.com', title: '首页', nodes: 10 },
      { ok: true, tag: 'div', text: '展开' },
      { url: 'https://example.com', title: '首页', nodes: 10 },
    ];

    const result = await panel.click({ text: '展开' });

    expect(result).toMatchObject({ ok: true, verified: true, pageChanged: false, navigated: false });
  });

  it('click 没点中时不等待也不比对，原样回错', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc.scriptQueue = [
      { url: 'https://example.com', title: '首页', nodes: 10 },
      { ok: false, reason: 'text-not-found', count: 0 },
    ];

    const result = await panel.click({ text: '不存在的按钮' });

    expect(result).toEqual({ ok: false, reason: 'text-not-found', count: 0 });
    // 没点中就不该再去取指纹（队列里应已空）
    expect(wc.scriptQueue).toEqual([]);
  });

  it('snapshot 带上标签 id 并对超长正文做截断', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    instances[0].webContents.scriptResult = {
      url: 'https://example.com',
      title: 'Example',
      text: 'x'.repeat(20_000),
      elements: [{ index: 0, tag: 'a', selector: '#a', text: 'go' }],
      truncated: false,
      scroll: { y: 0, height: 100 },
    };
    const snap = await panel.snapshot();
    expect(snap.title).toBe('Example');
    expect(snap.tabId).toBe(panel.getState().tabs[0].id);
    expect(snap.text).toContain('已截断');
  });

  it('readPageBlocks 调用分块脚本并返回语义块', async () => {
    // 回归：buildPageBlocksScript 曾因 require 写在函数作用域内而变成未定义。
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc.scriptResult = {
      url: 'https://example.com',
      title: 'Example',
      blocks: [{ index: 0, tag: 'p', text: 'hello', chars: 5, headingPath: [], anchor: null }],
      outline: [],
      totalChars: 5,
      totalBlocks: 1,
      truncated: false,
      frames: { total: 0, sameOrigin: 0, crossOrigin: 0 },
      stats: { hidden: 0, skipped: 0, duplicates: 0, fallback: false },
      elapsedMs: 1,
    };
    const result = await panel.readPageBlocks({});
    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0].text).toBe('hello');
    expect(wc.lastScript).toContain('document');
  });

  it('状态广播包含 tabs、favicon 与 loading', async () => {
    const { panel, instances, states } = setup();
    await panel.open('example.com');
    instances[0].webContents.emit('page-favicon-updated', ['https://example.com/favicon.ico']);
    instances[0].webContents.emit('page-title-updated', 'Example Domain');
    instances[0].webContents.emit('did-start-loading');

    const last = states[states.length - 1];
    expect(last.tabs[0].favicon).toBe('https://example.com/favicon.ico');
    expect(last.tabs[0].title).toBe('Example Domain');
    expect(last.loading).toBe(true);
  });

  it('页面 target=_blank 会在新标签打开（不顶掉当前页）', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const handler = instances[0].webContents.windowOpenHandler;
    const result = handler({ url: 'https://example.org/popup' });
    expect(result).toEqual({ action: 'deny' });
    expect(panel.getState().tabCount).toBe(2);
  });

  it('open 本地路径时真的 loadURL 到 file://（不被当成搜索词）', async () => {
    const { panel, instances } = setup();
    await panel.open('E:/software_cache/si-octo/outputs/a/si-octo-client-share-ui.html');
    expect(instances[0].webContents.loadCalls).toEqual([
      'file:///E:/software_cache/si-octo/outputs/a/si-octo-client-share-ui.html',
    ]);
  });

  it('远程页面自己跳本地文件会被拦截', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc.emit('will-navigate', 'file:///E:/secret.html');
    expect(wc.lastEvent.prevented).toBe(true);
  });

  it('本地文件页内部跳本地文件放行（产物 HTML 互链）', async () => {
    const { panel, instances } = setup();
    await panel.open('E:/out/a.html');
    const wc = instances[0].webContents;
    expect(wc.getURL()).toBe('file:///E:/out/a.html');
    wc.emit('will-navigate', 'file:///E:/out/b.html');
    expect(wc.lastEvent.prevented).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────
// 新增脚本与纯函数契约
// ─────────────────────────────────────────────────────────────
describe('新增脚本与纯函数契约', () => {
  it('buildLocateTargetScript 内联定位逻辑并带上 selector/nth', () => {
    const script = buildLocateTargetScript({ selector: '#go', nth: 2 });
    expect(script).toContain('textMatchRank');
    expect(script).toContain('#go');
    expect(script).toContain('const nth = 2');
    // 真实鼠标定位依赖中心点坐标
    expect(script).toContain('centerX');
    expect(script).toContain('inViewport');
  });

  it('buildSelectScript 明确告诉模型自定义下拉该改用 click', () => {
    const script = buildSelectScript({ selector: '#city', text: '上海' });
    expect(script).toContain('#city');
    expect(script).toContain('上海');
    expect(script).toContain('not-a-select');
    expect(script).toContain('browser_click');
  });

  it('parseKeySpec 归一化别名与组合键', () => {
    expect(parseKeySpec('Enter')).toEqual({ keyCode: 'Enter', modifiers: [], printable: false });
    expect(parseKeySpec('esc')).toEqual({ keyCode: 'Escape', modifiers: [], printable: false });
    expect(parseKeySpec('ctrl+shift+k')).toEqual({
      keyCode: 'K',
      modifiers: ['control', 'shift'],
      printable: true,
    });
    expect(parseKeySpec('PageDown')).toMatchObject({ keyCode: 'PageDown', printable: false });
    expect(parseKeySpec('f5')).toMatchObject({ keyCode: 'F5' });
    expect(() => parseKeySpec('')).toThrow(/requires a key/);
  });

  it('normalizeConsoleArgs 同时兼容新旧 event 签名', () => {
    // 旧签名：(event, level:number, message, line, sourceId)
    expect(normalizeConsoleArgs([{}, 3, 'boom', 12, 'a.js'])).toMatchObject({
      level: 'error',
      levelCode: 3,
      message: 'boom',
      line: 12,
      source: 'a.js',
    });
    // 新签名：(event, details)
    expect(
      normalizeConsoleArgs([{}, { level: 'warning', message: 'warn', lineNumber: 7, sourceId: 'b.js' }]),
    ).toMatchObject({ level: 'warning', message: 'warn', line: 7 });
  });

  it('normalizeNetworkEntry 丢弃非 HTTP 流量并截断超长 URL', () => {
    expect(normalizeNetworkEntry({ url: 'data:text/plain,hi' })).toBeNull();
    expect(normalizeNetworkEntry({ url: 'blob:https://a/b' })).toBeNull();
    const entry = normalizeNetworkEntry({
      url: `https://example.com/${'x'.repeat(400)}`,
      method: 'post',
      statusCode: 201,
      resourceType: 'xhr',
    });
    expect(entry.method).toBe('POST');
    expect(entry.status).toBe(201);
    expect(entry.url.length).toBeLessThanOrEqual(300);
    expect(entry.url.endsWith('...')).toBe(true);
  });

  it('sanitizeEvaluateResult 截断超长结果、把 undefined 收成 null', () => {
    expect(sanitizeEvaluateResult(undefined)).toBeNull();
    expect(sanitizeEvaluateResult(42)).toBe(42);
    expect(sanitizeEvaluateResult({ a: 1 })).toEqual({ a: 1 });
    const long = sanitizeEvaluateResult('y'.repeat(30_000));
    expect(typeof long).toBe('string');
    expect(long).toContain('已截断');
    const circular = {};
    circular.self = circular;
    expect(sanitizeEvaluateResult(circular)).toContain('无法序列化');
  });
});

// ─────────────────────────────────────────────────────────────
// 新增操作原语与诊断采集
// ─────────────────────────────────────────────────────────────
describe('hover / press_key / select_option / 诊断（假 webContents 实测）', () => {
  function setup() {
    const { FakeWebContentsView, instances } = createFakeViewCtor();
    const panel = createBrowserPanel({
      WebContentsView: FakeWebContentsView,
      onState: () => {},
      log: () => {},
    });
    return { panel, instances };
  }

  it('hover 往元素中心发两次真实 mouseMove（确保 mouseenter 触发）', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc.scriptQueue = [
      {
        ok: true,
        tag: 'div',
        text: '更多',
        selector: '#more',
        matched: 1,
        inViewport: true,
        rect: { x: 10, y: 20, width: 100, height: 40, centerX: 60, centerY: 40 },
      },
    ];

    const result = await panel.hover({ text: '更多' });

    expect(result).toMatchObject({ ok: true, hovered: true, text: '更多' });
    const moves = wc.inputEvents.filter((event) => event.type === 'mouseMove');
    expect(moves).toHaveLength(2);
    expect(moves[1]).toMatchObject({ x: 60, y: 40 });
  });

  it('hover 元素不在视口时明确回错，且不发鼠标事件', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc.scriptQueue = [
      {
        ok: true,
        tag: 'div',
        text: '隐藏',
        selector: '#h',
        matched: 1,
        inViewport: false,
        rect: { centerX: 0, centerY: 0 },
      },
    ];

    const result = await panel.hover({ selector: '#h' });

    expect(result).toMatchObject({ ok: false, reason: 'element-not-in-viewport' });
    expect(wc.inputEvents).toHaveLength(0);
  });

  it('press_key 对可打印键发 keyDown/char/keyUp，并回报 pageChanged', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc.scriptQueue = [
      { url: 'https://example.com', title: 't', nodes: 10 },
      { url: 'https://example.com', title: 't', nodes: 11 },
    ];

    const result = await panel.pressKey({ key: 'Control+A' });

    expect(result).toMatchObject({ ok: true, keyCode: 'A', modifiers: ['control'], pageChanged: true });
    expect(wc.inputEvents.map((event) => event.type)).toEqual(['keyDown', 'char', 'keyUp']);
  });

  it('press_key 对不可打印键（Escape）不额外发 char', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc.scriptQueue = [
      { url: 'https://example.com', title: 't', nodes: 10 },
      { url: 'https://example.com', title: 't', nodes: 8 },
    ];

    await panel.pressKey({ key: 'Escape' });

    expect(wc.inputEvents.map((event) => event.type)).toEqual(['keyDown', 'keyUp']);
  });

  it('press_key 先聚焦 selector，元素不存在时回 selector-not-found', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc.scriptQueue = [{ url: 'https://example.com', title: 't', nodes: 10 }, 'selector-not-found'];

    const result = await panel.pressKey({ key: 'Enter', selector: '#missing' });

    expect(result).toMatchObject({ ok: false, reason: 'selector-not-found' });
    expect(wc.inputEvents).toHaveLength(0);
  });

  it('select_option 把 selector/value/text 交给页面脚本', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc.scriptResult = { ok: true, value: '2', selected: [{ value: '2', label: '二级' }] };

    const result = await panel.selectOption({ selector: '#level', text: '二级' });

    expect(result).toMatchObject({ ok: true, value: '2' });
    expect(wc.lastScript).toContain('#level');
    expect(wc.lastScript).toContain('二级');
  });

  it('click realClick=true 走定位 + 真实鼠标事件，并仍做自校验', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc.scriptQueue = [
      { url: 'https://example.com', title: 't', nodes: 10 },
      {
        ok: true,
        tag: 'button',
        text: '提交',
        selector: '#submit',
        matched: 1,
        inViewport: true,
        rect: { x: 0, y: 0, width: 80, height: 30, centerX: 40, centerY: 15 },
      },
      { url: 'https://example.com', title: 't', nodes: 12 },
    ];

    const result = await panel.click({ text: '提交', realClick: true });

    expect(result).toMatchObject({ ok: true, via: 'mouse', pageChanged: true });
    expect(wc.inputEvents.map((event) => event.type)).toEqual(['mouseMove', 'mouseDown', 'mouseUp']);
  });

  it('console-message 进环形缓冲，可按级别过滤与清空', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc.emit('console-message', 1, 'hello', 3, 'app.js');
    wc.emit('console-message', 3, 'boom', 12, 'app.js');

    const all = panel.getConsoleMessages({ limit: 10 });
    expect(all.total).toBe(2);
    expect(all.entries[1]).toMatchObject({ level: 'error', message: 'boom', line: 12 });

    const errors = panel.getConsoleMessages({ level: 'error' });
    expect(errors.total).toBe(1);
    expect(errors.entries[0].message).toBe('boom');

    panel.getConsoleMessages({ clear: true });
    expect(panel.getConsoleMessages().total).toBe(0);
  });

  it('网络请求按 webContentsId 认领到对应标签', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    // panel 在第一个标签创建时就订阅了这个 session 的 webRequest
    wc.session.webRequest.__completed({
      webContentsId: wc.id,
      url: 'https://example.com/api/user',
      method: 'get',
      statusCode: 200,
      resourceType: 'xhr',
    });
    // 不属于本 panel 标签的请求不该被记进来
    wc.session.webRequest.__completed({
      webContentsId: 9999,
      url: 'https://other.example/api',
      method: 'GET',
      statusCode: 200,
    });

    const list = panel.getNetworkRequests({ limit: 10 });
    expect(list.total).toBe(1);
    expect(list.entries[0]).toMatchObject({
      method: 'GET',
      url: 'https://example.com/api/user',
      status: 200,
    });

    expect(panel.getNetworkRequests({ filter: 'api/user' }).total).toBe(1);
    expect(panel.getNetworkRequests({ filter: 'nothing' }).total).toBe(0);
  });

  it('evaluate 清洗返回值，超时则报错而不是永久挂住', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc.scriptResult = { a: 1 };
    expect(await panel.evaluate('({ a: 1 })')).toEqual({ a: 1 });

    wc.executeJavaScript = () => new Promise(() => {});
    await expect(panel.evaluate('while (true) {}', { timeoutMs: 1_000 })).rejects.toThrow(/timed out/);
  });
});

// ─────────────────────────────────────────────────────────────
// 对话框拦截与截图取景
// ─────────────────────────────────────────────────────────────
describe('对话框拦截契约', () => {
  it('buildDialogHookScript 覆写三个 API 并带上策略与标记', () => {
    const script = buildDialogHookScript({ accept: true, promptText: '确认删除' });
    expect(script).toContain('window.alert');
    expect(script).toContain('window.confirm');
    expect(script).toContain('window.prompt');
    expect(script).toContain(DIALOG_MARKER);
    expect(script).toContain('const ACCEPT = true');
    expect(script).toContain('确认删除');
    // 重复注入只更新策略，不能重复包裹
    expect(script).toContain('__simeDialogHook');
  });

  it('parseDialogRecord 只认标记行，非法内容返回 null', () => {
    expect(parseDialogRecord('普通日志')).toBeNull();
    expect(parseDialogRecord(`${DIALOG_MARKER}not-json`)).toBeNull();
    expect(parseDialogRecord(`${DIALOG_MARKER}${JSON.stringify({ type: 'other' })}`)).toBeNull();
    expect(
      parseDialogRecord(`${DIALOG_MARKER}${JSON.stringify({ type: 'confirm', message: '要删除吗', answer: false, at: 123 })}`),
    ).toEqual({ type: 'confirm', message: '要删除吗', answer: false, at: 123 });
  });
});

describe('对话框记录与会话策略（假 webContents 实测）', () => {
  function setup() {
    const { FakeWebContentsView, instances } = createFakeViewCtor();
    const panel = createBrowserPanel({
      WebContentsView: FakeWebContentsView,
      onState: () => {},
      log: () => {},
    });
    return { panel, instances };
  }

  it('对话框记录进单独缓冲，不污染 console 列表', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc.emit('console-message', 1, `${DIALOG_MARKER}${JSON.stringify({ type: 'confirm', message: '要删除吗', answer: false })}`);
    wc.emit('console-message', 1, '普通日志', 3, 'app.js');

    const dialogs = panel.getDialogs();
    expect(dialogs.total).toBe(1);
    expect(dialogs.entries[0]).toMatchObject({ type: 'confirm', message: '要删除吗', answer: false });
    // 对话框不该出现在 console 列表里
    expect(panel.getConsoleMessages().total).toBe(1);

    panel.getDialogs({ clear: true });
    expect(panel.getDialogs().total).toBe(0);
  });

  it('setDialogPolicy 保存策略并把注入脚本带到页面', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;

    const result = await panel.setDialogPolicy({ accept: true, promptText: '同意' });

    expect(result).toMatchObject({ policy: { accept: true, promptText: '同意' } });
    expect(wc.lastScript).toContain('const ACCEPT = true');
    expect(wc.lastScript).toContain('同意');
    expect(panel.getDialogs().policy).toEqual({ accept: true, promptText: '同意' });
  });

  it('dom-ready 时自动注入拦截脚本（导航后重装）', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;
    wc.lastScript = '';

    wc.emit('dom-ready');
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(wc.lastScript).toContain('__simeDialogHook');
    expect(wc.lastScript).toContain(DIALOG_MARKER);
  });
});

describe('screenshot 取景（视口 / 元素 / 整页）', () => {
  function setup() {
    const { FakeWebContentsView, instances } = createFakeViewCtor();
    const panel = createBrowserPanel({
      WebContentsView: FakeWebContentsView,
      onState: () => {},
      log: () => {},
    });
    return { panel, instances };
  }

  function withVisibleBounds(panel) {
    panel.setBounds({ x: 0, y: 0, width: 320, height: 200, visible: true }, { width: 1000, height: 800 });
  }

  it('默认截视口，mode=viewport', async () => {
    const { panel } = setup();
    await panel.open('example.com');
    withVisibleBounds(panel);

    const shot = await panel.screenshot();

    expect(shot).toMatchObject({ mode: 'viewport', format: 'png', width: 320, height: 200 });
  });

  it('指定 selector 时按元素 rect 裁剪', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    withVisibleBounds(panel);
    const wc = instances[0].webContents;
    wc.scriptQueue = [
      {
        ok: true,
        tag: 'div',
        text: '卡片',
        selector: '#card',
        matched: 1,
        inViewport: true,
        rect: { x: 10, y: 20, width: 100, height: 50, centerX: 60, centerY: 45 },
      },
    ];

    const shot = await panel.screenshot({ selector: '#card' });

    expect(shot).toMatchObject({ mode: 'element', selector: '#card' });
    expect(wc.captureRect).toEqual({ x: 10, y: 20, width: 100, height: 50 });
  });

  it('selector 定位失败时原样回错，不截图', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    withVisibleBounds(panel);
    instances[0].webContents.scriptQueue = [{ ok: false, reason: 'selector-not-found', count: 0 }];

    const shot = await panel.screenshot({ selector: '#nope' });

    expect(shot).toEqual({ ok: false, reason: 'selector-not-found', count: 0 });
    expect(instances[0].webContents.captureCount ?? 0).toBe(0);
  });

  it('fullPage 在无 debugger 时回退视口并标 fallback', async () => {
    const { panel } = setup();
    await panel.open('example.com');
    withVisibleBounds(panel);

    const shot = await panel.screenshot({ fullPage: true });

    expect(shot).toMatchObject({ mode: 'viewport', fullPage: false, fallback: true });
  });

  it('fullPage 走 CDP，超高时截断并标 truncated，用完 detach', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    withVisibleBounds(panel);
    const wc = instances[0].webContents;
    wc.debugger = {
      attached: false,
      isAttached() {
        return this.attached;
      },
      attach() {
        this.attached = true;
      },
      detach() {
        this.attached = false;
      },
      async sendCommand(method) {
        if (method === 'Page.getLayoutMetrics') return { cssContentSize: { width: 800, height: 12_000 } };
        if (method === 'Page.captureScreenshot') return { data: Buffer.from('full-page').toString('base64') };
        return {};
      },
    };

    const shot = await panel.screenshot({ fullPage: true });

    expect(shot).toMatchObject({ mode: 'fullPage', width: 800, truncated: true, fullHeight: 12_000 });
    expect(shot.height).toBe(MAX_FULLPAGE_HEIGHT);
    expect(shot.base64).toBe(Buffer.from('full-page').toString('base64'));
    expect(wc.debugger.attached).toBe(false);
  });

  it('DevTools 已占用 debugger 时让路，不去 attach/detach', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    withVisibleBounds(panel);
    const wc = instances[0].webContents;
    let attachCalled = false;
    wc.debugger = {
      isAttached: () => true,
      attach() {
        attachCalled = true;
      },
      detach() {
        throw new Error('不该 detach 别人的 debugger');
      },
      async sendCommand() {
        return {};
      },
    };

    const shot = await panel.screenshot({ fullPage: true });

    expect(attachCalled).toBe(false);
    expect(shot).toMatchObject({ fallback: true, mode: 'viewport' });
  });
});

// ─────────────────────────────────────────────────────────────
// beforeunload 放行 + iframe（frame 链）
// ─────────────────────────────────────────────────────────────
describe('beforeunload 放行', () => {
  function setup() {
    const { FakeWebContentsView, instances } = createFakeViewCtor();
    const panel = createBrowserPanel({
      WebContentsView: FakeWebContentsView,
      onState: () => {},
      log: () => {},
    });
    return { panel, instances };
  }

  it('will-prevent-unload 时调 preventDefault（不让页面拦住离开）', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;

    wc.emit('will-prevent-unload');

    expect(wc.lastEvent.prevented).toBe(true);
  });
});

describe('iframe frame 链契约', () => {
  it('splitFrameSelector 解析 >>> 链', () => {
    expect(splitFrameSelector('#go')).toEqual({ framePath: [], target: '#go' });
    expect(splitFrameSelector('iframe#main >>> button.submit')).toEqual({
      framePath: ['iframe#main'],
      target: 'button.submit',
    });
    expect(splitFrameSelector('iframe.a >>> iframe.b >>> #deep')).toEqual({
      framePath: ['iframe.a', 'iframe.b'],
      target: '#deep',
    });
  });

  it('buildLocateTargetScript 注入 frame 链并内联坐标换算', () => {
    const script = buildLocateTargetScript({ selector: 'iframe#main >>> #go' });
    expect(script).toContain('const framePath = ["iframe#main"]');
    expect(script).toContain('frameOrigin');
    expect(script).toContain('frame-not-enterable');
    expect(script).toContain('const offsetX');
    // rect 必须换算到主文档坐标，否则 hover/真实点击会偏移
    expect(script).toContain('rect.left + offsetX');
  });

  it('buildClickScript / buildTypeScript / buildSelectScript 同样支持 frame 链', () => {
    expect(buildClickScript({ selector: 'iframe#main >>> #go' })).toContain('const framePath = ["iframe#main"]');
    expect(buildClickScript({ selector: 'iframe#main >>> #go' })).toContain('frame-not-enterable');

    expect(buildTypeScript({ selector: 'iframe#main >>> #q', text: 'hi' })).toContain(
      'const framePath = ["iframe#main"]',
    );
    expect(buildSelectScript({ selector: 'iframe#main >>> #city', value: 'sh' })).toContain(
      'const framePath = ["iframe#main"]',
    );
  });

  it('buildFocusScript 支持 frame 链（press_key 聚焦用）', () => {
    const script = buildFocusScript('iframe#main >>> #q');
    expect(script).toContain('const framePath = ["iframe#main"]');
    expect(script).toContain('frame-not-enterable');
    expect(script).toContain('root.activeElement');
  });

  it('snapshot 脚本扫描同源 iframe 并统计跨域帧', () => {
    const script = buildSnapshotScript();
    expect(script).toContain('frameStats');
    expect(script).toContain("querySelectorAll('iframe')");
    expect(script).toContain('crossOrigin');
    expect(script).toContain('framePrefix');
    // iframe 内元素取样式必须用子文档自己的 window
    expect(script).toContain('ownerDocument');
  });
});

// ─────────────────────────────────────────────────────────────
// 真实环境验证发现的回归点（见 outputs/iframe-真实环境验证报告.md）
// ─────────────────────────────────────────────────────────────
describe('iframe 坐标：偏移必须在 scrollIntoView 之后重算', () => {
  it('locate 脚本里 frameOrigin 出现两次，且第二次在 scrollIntoView 之后', () => {
    const script = buildLocateTargetScript({ selector: 'iframe#main >>> #go' });

    // 第一次：进入 frame 拿 doc；第二次：滚动后重算偏移（scrollIntoView 会同时滚动主文档）
    // 用 `... : null` 计数：函数定义本身也叫 frameOrigin(framePath)，不能把定义算进去
    expect(script.split('frameOrigin(framePath) : null').length - 1).toBe(2);

    const scrollIndex = script.indexOf('scrollIntoView');
    const lastOriginIndex = script.lastIndexOf('frameOrigin(framePath) : null');
    expect(scrollIndex).toBeGreaterThan(-1);
    expect(lastOriginIndex).toBeGreaterThan(scrollIndex);

    // 偏移变量必须定义在重算之后才被 rect 使用
    const offsetIndex = script.indexOf('const offsetX = origin ? origin.x : 0;');
    expect(offsetIndex).toBeGreaterThan(scrollIndex);
    expect(script.indexOf('rect.left + offsetX')).toBeGreaterThan(offsetIndex);
  });

  it('返回的 selector 带上 frame 前缀，模型才能回主文档复定位', () => {
    const script = buildLocateTargetScript({ selector: 'iframe#main >>> #go' });
    expect(script).toContain("framePath.join(' >>> ')");
  });
});

// ─────────────────────────────────────────────────────────────
// 快捷键：网页（WebContentsView）有焦点时渲染层收不到 keydown，
// 必须由主进程 before-input-event 接住，否则「看着网页按 Ctrl+T」全无反应。
// ─────────────────────────────────────────────────────────────
describe('快捷键主进程兜底', () => {
  function setup() {
    const { FakeWebContentsView, instances } = createFakeViewCtor();
    const commands = [];
    const panel = createBrowserPanel({
      WebContentsView: FakeWebContentsView,
      onCommand: (payload) => commands.push(payload),
      log: () => {},
    });
    return { panel, instances, commands };
  }

  /** Electron 的 before-input-event 入参：key 用 accelerator 名称（方向键是 'Left'/'Right'） */
  function keyDown(key, extra = {}) {
    return { type: 'keyDown', key, control: false, meta: false, alt: false, shift: false, ...extra };
  }

  it('Ctrl+T 新建标签并拦下默认行为', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;

    wc.emit('before-input-event', keyDown('t', { control: true }));

    expect(wc.lastEvent.prevented).toBe(true);
    expect(panel.getState().tabCount).toBe(2);
  });

  it('Ctrl+L 拦下按键并让渲染层聚焦地址栏', async () => {
    const { panel, instances, commands } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;

    wc.emit('before-input-event', keyDown('l', { control: true }));

    expect(wc.lastEvent.prevented).toBe(true);
    expect(commands).toEqual([{ type: 'focus-address' }]);
  });

  it('Ctrl+W 关掉当前标签（延到事件结束后再销毁视图）', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    await panel.openTab('example.org');
    const wc = instances[1].webContents;

    wc.emit('before-input-event', keyDown('w', { control: true }));
    // 回调里用 setTimeout 0 推迟销毁：这里等一轮宏任务
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(wc.lastEvent.prevented).toBe(true);
    expect(panel.getState().tabCount).toBe(1);
    expect(wc.destroyed).toBe(true);
  });

  it('Ctrl+R 刷新当前页', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;

    wc.emit('before-input-event', keyDown('r', { control: true }));

    expect(wc.lastEvent.prevented).toBe(true);
    expect(wc.reloaded).toBe(true);
  });

  it('Alt+← 后退、Alt+→ 前进，都拦下默认行为', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;

    wc.emit('before-input-event', keyDown('Left', { alt: true }));
    expect(wc.lastEvent.prevented).toBe(true);
    expect(wc.backCalled).toBe(true);

    wc.emit('before-input-event', keyDown('Right', { alt: true }));
    expect(wc.lastEvent.prevented).toBe(true);
  });

  it('无修饰键 / 非 keyDown 的输入原样放行，不抢页面按键', async () => {
    const { panel, instances, commands } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;

    wc.emit('before-input-event', keyDown('t'));
    wc.emit('before-input-event', { ...keyDown('l', { control: true }), type: 'keyUp' });

    expect(wc.lastEvent.prevented).toBe(false);
    expect(commands).toEqual([]);
    expect(panel.getState().tabCount).toBe(1);
  });

  it('Ctrl+Shift+T 交回页面，不新建标签', async () => {
    const { panel, instances } = setup();
    await panel.open('example.com');
    const wc = instances[0].webContents;

    wc.emit('before-input-event', keyDown('t', { control: true, shift: true }));

    // 「恢复关闭的标签」没实现，就不能把 Ctrl+Shift+T 变成新建
    expect(wc.lastEvent.prevented).toBe(false);
    expect(panel.getState().tabCount).toBe(1);
  });

  it('标签数到上限时 Ctrl+T 只记日志，不产生未处理拒绝', async () => {
    const { FakeWebContentsView, instances } = createFakeViewCtor();
    const logs = [];
    const panel = createBrowserPanel({
      WebContentsView: FakeWebContentsView,
      log: (message) => logs.push(message),
    });
    for (let index = 0; index < MAX_TABS; index += 1) {
      await panel.openTab(`example.com/${index}`);
    }
    expect(panel.getState().tabCount).toBe(MAX_TABS);

    const wc = instances[instances.length - 1].webContents;
    wc.emit('before-input-event', keyDown('t', { control: true }));
    // 等待 openTab 的 rejected promise 被 .catch 接住
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(panel.getState().tabCount).toBe(MAX_TABS);
    expect(logs.some((line) => line.includes('new tab via shortcut failed'))).toBe(true);
  });
});
