/**
 * browser-bridge 测试
 *
 * 覆盖：
 *   - 鉴权：无 token / 错 token 一律 401，health 也不例外
 *   - 分发：/open 与 /click 参数透传到面板；未打开面板时操作类接口返回 409
 *   - 错误：未知路径 404、非法 JSON body 400
 *   - buildBrowserBridgeEnv：只有桥真正监听成功时才注入 env（否则工具不注册）
 *
 * 用真实 loopback HTTP 驱动（fetch 是本机回环，速度可控），面板用假实现。
 */
'use strict';

const { createBrowserBridge, buildBrowserBridgeEnv } = require('../src/main/browser-bridge.cjs');

function createFakePanel() {
  const calls = [];
  let opened = false;
  const record = (name) => (payload) => {
    calls.push([name, payload]);
    return { ok: true, name };
  };
  return {
    calls,
    isOpen: () => opened,
    async open(url) {
      calls.push(['open', url]);
      opened = true;
      return { open: true, url };
    },
    async navigate(url) {
      calls.push(['navigate', url]);
      return { open: true, url };
    },
    getState: () => ({ open: opened, visible: false, url: 'https://example.com' }),
    back: record('back'),
    forward: record('forward'),
    reload: record('reload'),
    close: () => {
      calls.push(['close']);
      opened = false;
      return { open: false };
    },
    getText: async () => 'page text',
    snapshot: async () => ({ url: 'https://example.com', title: 't', text: 'x', elements: [] }),
    readPageBlocks: async (options) => {
      calls.push(['readPageBlocks', options]);
      return {
        url: 'https://example.com',
        title: 't',
        blocks: [{ index: 0, tag: 'p', text: '一段正文', chars: 4, headingPath: ['一'], anchor: '#a' }],
        outline: [{ level: 1, text: '一', index: 0 }],
        totalChars: 4,
        totalBlocks: 1,
        truncated: false,
        frames: { total: 0, sameOrigin: 0, crossOrigin: 0 },
        stats: { hidden: 0, skipped: 0, duplicates: 0, fallback: false },
        elapsedMs: 1,
      };
    },
    screenshot: async (options) => {
      calls.push(['screenshot', options]);
      return { format: 'png', base64: 'AAA' };
    },
    getDialogs: async (options) => {
      calls.push(['getDialogs', options]);
      return { total: 0, entries: [] };
    },
    setDialogPolicy: async (target) => {
      calls.push(['setDialogPolicy', target]);
      return { policy: target };
    },
    click: async (target) => {
      calls.push(['click', target]);
      return { ok: true };
    },
    type: async (target) => {
      calls.push(['type', target]);
      return { ok: true };
    },
    scroll: async (dy) => {
      calls.push(['scroll', dy]);
      return { y: dy };
    },
    waitFor: async (selector, timeoutMs) => {
      calls.push(['waitFor', { selector, timeoutMs }]);
      return true;
    },
    evaluate: async (script, options) => {
      calls.push(['evaluate', { script, options }]);
      return 1;
    },
    // ── 新增操作原语 ──
    hover: async (target) => {
      calls.push(['hover', target]);
      return { ok: true, hovered: true };
    },
    pressKey: async (target) => {
      calls.push(['pressKey', target]);
      return { ok: true, keyCode: target.key };
    },
    selectOption: async (target) => {
      calls.push(['selectOption', target]);
      return { ok: true, value: target.value ?? '' };
    },
    // ── 诊断 ──
    getConsoleMessages: async (options) => {
      calls.push(['getConsoleMessages', options]);
      return { total: 0, entries: [] };
    },
    getNetworkRequests: async (options) => {
      calls.push(['getNetworkRequests', options]);
      return { total: 0, entries: [] };
    },
    setBounds: (rect, container) => {
      calls.push(['setBounds', { rect, container }]);
      return { visible: rect.visible };
    },
    // ── 多标签 ──
    async openTab(url) {
      calls.push(['openTab', url]);
      opened = true;
      return { open: true, tabCount: 1, url: url ?? '' };
    },
    closeTab(tabId) {
      calls.push(['closeTab', tabId]);
      return { open: opened, tabCount: 0 };
    },
    activateTab(tabId) {
      calls.push(['activateTab', tabId]);
      return { open: opened, activeTabId: tabId };
    },
    listTabs: () => [
      { id: 1, url: 'https://example.com', title: 't', favicon: null, loading: false, active: true },
    ],
  };
}

async function withBridge(run) {
  const panel = createFakePanel();
  // 这些用例验证的是桥的转发语义，不涉及授权闸，故显式放开（默认是关）
  const bridge = createBrowserBridge({ panel, token: 'test-token', log: () => {}, aiReadEnabled: true });
  const endpoint = await bridge.start();
  try {
    await run({ panel, bridge, endpoint });
  } finally {
    await bridge.stop();
  }
}

describe('browser-bridge 鉴权', () => {
  it('无 token 请求返回 401', async () => {
    await withBridge(async ({ endpoint }) => {
      const res = await fetch(`${endpoint.url}/state`);
      expect(res.status).toBe(401);
      const body = await res.json();
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe('unauthorized');
    });
  });

  it('错误 token 返回 401', async () => {
    await withBridge(async ({ endpoint }) => {
      const res = await fetch(`${endpoint.url}/state`, { headers: { Authorization: 'Bearer wrong' } });
      expect(res.status).toBe(401);
    });
  });

  it('health 也必须带 token', async () => {
    await withBridge(async ({ endpoint }) => {
      const anonymous = await fetch(`${endpoint.url}/health`);
      expect(anonymous.status).toBe(401);
      const authorized = await fetch(`${endpoint.url}/health`, {
        headers: { 'X-Sime-Browser-Token': 'test-token' },
      });
      expect(authorized.status).toBe(200);
      expect((await authorized.json()).data.ready).toBe(true);
    });
  });
});

describe('browser-bridge 分发', () => {
  const auth = { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' };

  it('/open 透传 url 并返回面板状态', async () => {
    await withBridge(async ({ endpoint, panel }) => {
      const res = await fetch(`${endpoint.url}/open`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ url: 'example.com' }),
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);
      expect(body.data.url).toBe('example.com');
      expect(panel.calls[0]).toEqual(['open', 'example.com']);
    });
  });

  it('面板未打开时操作类接口返回 409（而不是悄悄建空视图）', async () => {
    await withBridge(async ({ endpoint }) => {
      const res = await fetch(`${endpoint.url}/click`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ selector: '#go' }),
      });
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.error.code).toBe('browser-not-open');
    });
  });

  it('打开后 /click 与 /type 参数正确透传', async () => {
    await withBridge(async ({ endpoint, panel }) => {
      await fetch(`${endpoint.url}/open`, { method: 'POST', headers: auth, body: JSON.stringify({ url: 'example.com' }) });
      await fetch(`${endpoint.url}/click`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ selector: '#go', text: '登录' }),
      });
      await fetch(`${endpoint.url}/type`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ selector: '#q', text: 'hello', submit: true }),
      });
      expect(panel.calls).toContainEqual(['click', { selector: '#go', text: '登录' }]);
      expect(panel.calls).toContainEqual(['type', { selector: '#q', text: 'hello', submit: true }]);
    });
  });

  it('GET /state 与 /snapshot 返回数据', async () => {
    await withBridge(async ({ endpoint }) => {
      const state = await (await fetch(`${endpoint.url}/state`, { headers: auth })).json();
      expect(state.data.url).toBe('https://example.com');

      await fetch(`${endpoint.url}/open`, { method: 'POST', headers: auth, body: JSON.stringify({ url: 'example.com' }) });
      const snapshot = await (await fetch(`${endpoint.url}/snapshot`, { headers: auth })).json();
      expect(snapshot.data.title).toBe('t');
    });
  });

  it('/read 只透传采集参数（query 属于工具层策略，桥不接）', async () => {
    await withBridge(async ({ endpoint, panel }) => {
      await fetch(`${endpoint.url}/open`, { method: 'POST', headers: auth, body: JSON.stringify({ url: 'example.com' }) });
      const res = await fetch(`${endpoint.url}/read`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ maxBlocks: 50, maxChars: 12000, query: '不该被透传' }),
      });
      const body = await res.json();
      expect(res.status).toBe(200);
      expect(panel.calls).toContainEqual(['readPageBlocks', { maxBlocks: 50, maxChars: 12000 }]);
      expect(body.data.blocks).toHaveLength(1);
      expect(body.data.totalBlocks).toBe(1);
    });
  });

  it('/tabs 返回标签列表（面板未打开也可查）', async () => {
    await withBridge(async ({ endpoint }) => {
      const res = await fetch(`${endpoint.url}/tabs`, { headers: auth });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.data).toHaveLength(1);
      expect(body.data[0].active).toBe(true);
    });
  });

  it('/tabs/open 可开新标签，/tabs/close 与 /tabs/activate 透传 tabId', async () => {
    await withBridge(async ({ endpoint, panel }) => {
      await fetch(`${endpoint.url}/tabs/open`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ url: 'example.org' }),
      });
      await fetch(`${endpoint.url}/tabs/close`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ tabId: 2 }),
      });
      await fetch(`${endpoint.url}/tabs/activate`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ tabId: 1 }),
      });

      expect(panel.calls).toContainEqual(['openTab', 'example.org']);
      expect(panel.calls).toContainEqual(['closeTab', 2]);
      expect(panel.calls).toContainEqual(['activateTab', 1]);
    });
  });

  it('/hover /press /select 与 /evaluate 参数正确透传', async () => {
    await withBridge(async ({ endpoint, panel }) => {
      await fetch(`${endpoint.url}/open`, { method: 'POST', headers: auth, body: JSON.stringify({ url: 'example.com' }) });
      await fetch(`${endpoint.url}/hover`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ selector: '#menu', text: '更多', nth: 2 }),
      });
      await fetch(`${endpoint.url}/press`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ key: 'Control+A', selector: '#q' }),
      });
      await fetch(`${endpoint.url}/select`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ selector: '#city', value: 'sh', text: '上海', values: ['sh'], nth: 1 }),
      });
      await fetch(`${endpoint.url}/evaluate`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ script: '1 + 1', timeoutMs: 5000 }),
      });

      expect(panel.calls).toContainEqual(['hover', { selector: '#menu', text: '更多', nth: 2 }]);
      expect(panel.calls).toContainEqual(['pressKey', { key: 'Control+A', selector: '#q' }]);
      expect(panel.calls).toContainEqual([
        'selectOption',
        { selector: '#city', value: 'sh', text: '上海', values: ['sh'], nth: 1 },
      ]);
      expect(panel.calls).toContainEqual(['evaluate', { script: '1 + 1', options: { timeoutMs: 5000 } }]);
    });
  });

  it('/console 与 /network 透传 limit / level / filter / clear', async () => {
    await withBridge(async ({ endpoint, panel }) => {
      await fetch(`${endpoint.url}/open`, { method: 'POST', headers: auth, body: JSON.stringify({ url: 'example.com' }) });
      await fetch(`${endpoint.url}/console`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ limit: 20, level: 'error', clear: true }),
      });
      await fetch(`${endpoint.url}/network`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ limit: 10, filter: '/api/', clear: false }),
      });

      expect(panel.calls).toContainEqual(['getConsoleMessages', { limit: 20, level: 'error', clear: true }]);
      expect(panel.calls).toContainEqual(['getNetworkRequests', { limit: 10, filter: '/api/', clear: false }]);
    });
  });

  it('面板未打开时新增原语同样返回 409', async () => {
    await withBridge(async ({ endpoint }) => {
      for (const path of [
        '/hover',
        '/press',
        '/select',
        '/console',
        '/network',
        '/dialogs',
        '/dialog-policy',
        '/screenshot',
      ]) {
        const res = await fetch(`${endpoint.url}${path}`, {
          method: 'POST',
          headers: auth,
          body: JSON.stringify({ selector: '#x', key: 'Enter', script: '1' }),
        });
        expect(res.status).toBe(409);
        expect((await res.json()).error.code).toBe('browser-not-open');
      }
    });
  });

  it('/screenshot 支持 fullPage/selector，/dialogs 与 /dialog-policy 透传', async () => {
    await withBridge(async ({ endpoint, panel }) => {
      await fetch(`${endpoint.url}/open`, { method: 'POST', headers: auth, body: JSON.stringify({ url: 'example.com' }) });
      await fetch(`${endpoint.url}/screenshot`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ fullPage: true }),
      });
      await fetch(`${endpoint.url}/screenshot`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ selector: '#card' }),
      });
      // 旧调用：GET 无 body 也要能走（等价视口截图）
      await fetch(`${endpoint.url}/screenshot`, { headers: auth });
      await fetch(`${endpoint.url}/dialogs`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ limit: 5, clear: true }),
      });
      await fetch(`${endpoint.url}/dialog-policy`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ accept: true, promptText: '同意' }),
      });

      const shots = panel.calls.filter((call) => call[0] === 'screenshot').map((call) => call[1]);
      expect(shots).toHaveLength(3);
      expect(shots[0]).toMatchObject({ fullPage: true });
      expect(shots[1]).toMatchObject({ selector: '#card' });
      expect(shots[2].fullPage).toBeUndefined();

      expect(panel.calls).toContainEqual(['getDialogs', { limit: 5, clear: true }]);
      expect(panel.calls).toContainEqual(['setDialogPolicy', { accept: true, promptText: '同意' }]);
    });
  });

  it('未知路径返回 404', async () => {
    await withBridge(async ({ endpoint }) => {
      const res = await fetch(`${endpoint.url}/nope`, { headers: auth });
      expect(res.status).toBe(404);
      expect((await res.json()).error.code).toBe('not-found');
    });
  });

  it('非法 JSON body 返回 400', async () => {
    await withBridge(async ({ endpoint }) => {
      const res = await fetch(`${endpoint.url}/open`, {
        method: 'POST',
        headers: auth,
        body: '{not-json',
      });
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe('bad-body');
    });
  });

  it('面板抛错时返回 500 且带上原始信息', async () => {
    const panel = createFakePanel();
    panel.open = async () => {
      throw new Error('boom');
    };
    const bridge = createBrowserBridge({ panel, token: 't', log: () => {}, aiReadEnabled: true });
    const endpoint = await bridge.start();
    try {
      const res = await fetch(`${endpoint.url}/open`, {
        method: 'POST',
        headers: { Authorization: 'Bearer t' },
        body: JSON.stringify({ url: 'x.com' }),
      });
      expect(res.status).toBe(500);
      expect((await res.json()).error.message).toBe('boom');
    } finally {
      await bridge.stop();
    }
  });
});

describe('AI 读取授权闸', () => {
  it('默认关闭：任何浏览器动作都被 403 拦下且带 AI_DISABLED', async () => {
    const panel = createFakePanel();
    const bridge = createBrowserBridge({ panel, token: 't', log: () => {} });
    const endpoint = await bridge.start();
    try {
      const res = await fetch(`${endpoint.url}/snapshot`, {
        method: 'POST',
        headers: { Authorization: 'Bearer t' },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe('AI_DISABLED');
      // 且确实没有下达到面板（拦截是真的，不是只换了状态码）
      expect(panel.calls).toEqual([]);
    } finally {
      await bridge.stop();
    }
  });

  it('HTTP 无提权路径：/ai-read 不存在（404）', async () => {
    // 本功能的安全底线：bridge token 会注入 agent 子进程
    //（buildBrowserBridgeEnv → AGENT_BROWSER_TOKEN），
    // 若授权能走 HTTP，被拦的 agent 就能自己 POST 一下解开闸。
    const panel = createFakePanel();
    const bridge = createBrowserBridge({ panel, token: 't', log: () => {} });
    const endpoint = await bridge.start();
    try {
      const res = await fetch(`${endpoint.url}/ai-read`, {
        method: 'POST',
        headers: { Authorization: 'Bearer t' },
        body: JSON.stringify({ enabled: true }),
      });
      expect(res.status).toBe(404);
      expect((await res.json()).error.code).toBe('not-found');

      // 且状态确实没被改变
      const stillBlocked = await fetch(`${endpoint.url}/state`, {
        headers: { Authorization: 'Bearer t' },
      });
      expect(stillBlocked.status).toBe(403);
    } finally {
      await bridge.stop();
    }
  });

  it('进程内 setAiRead 可开启与关闭，并即时生效', async () => {
    const panel = createFakePanel();
    const bridge = createBrowserBridge({ panel, token: 't', log: () => {} });
    const endpoint = await bridge.start();
    try {
      expect(bridge.setAiRead(true)).toEqual({ enabled: true });
      // 用 /state 验证放行：它在 ALLOWED_WHEN_CLOSED 里，不会与「面板未打开」混淆
      const ok = await fetch(`${endpoint.url}/state`, {
        headers: { Authorization: 'Bearer t' },
      });
      expect(ok.status).toBe(200);

      expect(bridge.setAiRead(false)).toEqual({ enabled: false });
      const blocked = await fetch(`${endpoint.url}/state`, {
        headers: { Authorization: 'Bearer t' },
      });
      expect(blocked.status).toBe(403);
      expect((await blocked.json()).error.code).toBe('AI_DISABLED');
    } finally {
      await bridge.stop();
    }
  });

  it('revealOnly 的 /open 受 autoReveal 开关约束，显式 open 不受影响', async () => {
    const panel = createFakePanel();
    const bridge = createBrowserBridge({ panel, token: 't', log: () => {}, aiReadEnabled: true });
    const endpoint = await bridge.start();
    const post = (body) =>
      fetch(`${endpoint.url}/open`, {
        method: 'POST',
        headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    try {
      // 默认允许：工具层自愈的 revealOnly 能展开面板
      const allowed = await post({ revealOnly: true });
      expect(allowed.status).toBe(200);
      expect(panel.calls.some(([name]) => name === 'open')).toBe(true);

      // 用户关掉「允许 AI 自动展开」：revealOnly 被拒
      expect(bridge.setAutoReveal(false)).toEqual({ enabled: false });
      const denied = await post({ revealOnly: true });
      expect(denied.status).toBe(403);
      expect((await denied.json()).error.code).toBe('AUTO_REVEAL_DISABLED');

      // 显式 browser_open（用户让它打开网页）不受该开关影响
      const explicit = await post({ url: 'example.com' });
      expect(explicit.status).toBe(200);
    } finally {
      await bridge.stop();
    }
  });

  it('只认明确的 true：字符串 / 缺失值都按关闭处理', async () => {
    const panel = createFakePanel();
    const bridge = createBrowserBridge({ panel, token: 't', log: () => {}, aiReadEnabled: true });
    const endpoint = await bridge.start();
    try {
      expect(bridge.setAiRead('false')).toEqual({ enabled: false });
      const res = await fetch(`${endpoint.url}/state`, {
        headers: { Authorization: 'Bearer t' },
      });
      expect(res.status).toBe(403);
    } finally {
      await bridge.stop();
    }
  });

  it('健康检查不泄露授权状态', async () => {
    // 持有 token 的调用方不该能从 /health 探到「现在能不能读」
    const panel = createFakePanel();
    const bridge = createBrowserBridge({ panel, token: 't', log: () => {}, aiReadEnabled: true });
    const endpoint = await bridge.start();
    try {
      const res = await fetch(`${endpoint.url}/health`, {
        headers: { Authorization: 'Bearer t' },
      });
      expect(res.status).toBe(200);
      expect((await res.json()).data).toEqual({ ready: true });
    } finally {
      await bridge.stop();
    }
  });
});

describe('buildBrowserBridgeEnv', () => {
  it('无 endpoint 时不注入任何变量', () => {
    expect(buildBrowserBridgeEnv(null)).toEqual({});
    expect(buildBrowserBridgeEnv({ url: '', token: '' })).toEqual({});
  });

  it('有 endpoint 时注入 enabled / url / token', () => {
    expect(buildBrowserBridgeEnv({ url: 'http://127.0.0.1:1234', token: 'abc' })).toEqual({
      AGENT_BROWSER_ENABLED: '1',
      AGENT_BROWSER_BRIDGE: 'http://127.0.0.1:1234',
      AGENT_BROWSER_TOKEN: 'abc',
    });
  });

  it('支持自定义前缀，便于一个宿主跑两个隔离的桥', () => {
    expect(buildBrowserBridgeEnv({ url: 'http://127.0.0.1:1234', token: 'abc' }, 'PREVIEW_BROWSER')).toEqual({
      PREVIEW_BROWSER_ENABLED: '1',
      PREVIEW_BROWSER_BRIDGE: 'http://127.0.0.1:1234',
      PREVIEW_BROWSER_TOKEN: 'abc',
    });
  });
});
