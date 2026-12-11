'use strict';

/**
 * 页面切块脚本（注入到页面主世界执行）。
 *
 * 为什么单独成文件：
 *   ① 它 ~240 行、内含 5 个嵌套函数，混在 browser-panel.cjs 里既难读也难定位；
 *   ② 拆出来后不依赖 electron，可以直接单测（见 page-blocks-script.test.cjs）；
 *   ③ 注入脚本是「字符串里的程序」，出错只在运行时暴露 —— 越容易读到越好。
 *
 * 契约：返回一段 JS 源码字符串，必须在页面主世界执行（window/document 可用）。
 * 产出结构与 sime-agent 侧 lib/browser/page-read.ts 的 PageBlock 对齐。
 */

/**
 * 页面切块脚本：把页面切成「语义块」，供 browser_read 按问题取段落。
 *
 * 为什么不复用 buildSnapshotScript：snapshot 的目标是「找可点元素 + 看个大概」，
 * 它返回整页 innerText —— 长文档必然在工具层（MAX_TEXT_LENGTH=12k）被截断，
 * 而模型真正想要的是「第 4 节里那个阈值」，不是「前 12000 字」。
 * 两者分工：snapshot 为「操作」服务，本脚本为「理解」服务。
 *
 * 切块规则（按可靠性排序）：
 *   1. 语义块标签（h1-h6 / p / li / pre / blockquote / figcaption / dd / summary）；
 *      父子重复时只保留内层 —— 外层 innerText 会包含内层，留着就是同一段读两遍；
 *   2. 表格单独成块并 markdown 化：企业场景里表格信息密度最高，innerText 会把行列压平；
 *   3. 兜底：整页 div 堆砌（SPA 常见）→ 取「文本够长且不含块级子元素」的容器；
 *   4. 每块都带「最近的标题路径」，模型据此知道自己在文档哪一节。
 *
 * 只读可见区域：隐藏元素（无 client rects / visibility:hidden / aria-hidden 祖先）不读。
 * 代价是虚拟滚动列表只能读到已挂载的部分 —— 这比「读一堆不在屏幕上的埋点文案」划算。
 */
function buildPageBlocksScript(options = {}) {
  const maxBlocks = Math.max(20, Math.min(2_000, Number(options.maxBlocks) || 600));
  const maxChars = Math.max(2_000, Math.min(400_000, Number(options.maxChars) || 200_000));
  return `
(() => {
  const MAX_BLOCKS = ${maxBlocks};
  const MAX_CHARS = ${maxChars};
  const MAX_TABLE_ROWS = 40;
  const MAX_TABLE_COLS = 12;
  const MIN_TEXT = 2;
  const startedAt = Date.now();

  const SKIP_SELECTOR = 'nav, aside, footer, [role="navigation"], [role="complementary"], [role="contentinfo"], [aria-hidden="true"], script, style, noscript, template, svg, canvas, [hidden]';

  const viewOf = (el) => (el && el.ownerDocument && el.ownerDocument.defaultView) || window;

  const isSkipped = (el) => {
    try { return !!(el && el.closest && el.closest(SKIP_SELECTOR)); } catch { return false; }
  };

  const isVisible = (el) => {
    try {
      if (el.getClientRects && el.getClientRects().length === 0) return false;
      const style = viewOf(el).getComputedStyle(el);
      if (!style) return true;
      if (style.visibility === 'hidden' || style.display === 'none') return false;
      if (style.opacity === '0') return false;
      return true;
    } catch { return true; }
  };

  /** 与 buildSnapshotScript 里那份同义：给模型一个能回指的短锚点，太长则放弃 */
  const cssPath = (el) => {
    try {
      if (!el || el.nodeType !== 1) return null;
      const parts = [];
      let node = el;
      while (node && node.nodeType === 1 && parts.length < 5) {
        if (node.id) {
          const view = viewOf(node);
          const escaped = view.CSS && view.CSS.escape ? view.CSS.escape(node.id) : node.id;
          parts.unshift('#' + escaped);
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
      const out = parts.join(' > ');
      return out && out.length <= 140 ? out : null;
    } catch { return null; }
  };

  const normalize = (value) => String(value || '')
    .replace(/\\u00a0/g, ' ')
    .replace(/[ \\t]+/g, ' ')
    .replace(/ *\\n */g, '\\n')
    .replace(/\\n{3,}/g, '\\n\\n')
    .trim();

  /**
   * 只去行尾空白与首尾空行，**保留行首缩进与换行**。
   *
   * 专给 <pre> 用：代码块/日志/对齐文本的缩进是内容本身，
   * 走 normalize 会被压成一整行，模型再也分不出层级。
   */
  const preserveWhitespace = (value) => String(value || '')
    .replace(/\\u00a0/g, ' ')
    .replace(/[ \\t]+$/gm, '')
    .replace(/\\n{3,}/g, '\\n\\n')
    .trim();

  /** 表格 → markdown：行列结构是表格的全部价值，压成一行文本等于丢掉它 */
  const tableToMarkdown = (table) => {
    try {
      const rows = Array.prototype.slice.call(table.rows || []);
      if (!rows.length) return '';
      const limit = Math.min(rows.length, MAX_TABLE_ROWS);
      const lines = [];
      let width = 0;
      for (let i = 0; i < limit; i += 1) {
        const cells = Array.prototype.slice.call(rows[i].cells || [], 0, MAX_TABLE_COLS)
          .map((cell) => normalize(cell.innerText || '').replace(/[|]/g, '/'));
        width = Math.max(width, cells.length);
        lines.push('| ' + cells.join(' | ') + ' |');
      }
      if (width < 1) return '';
      const sep = '| ' + Array.from({ length: width }, () => '---').join(' | ') + ' |';
      // 没有 <th> 的纯数据表：markdown 必须有表头行，直接拿第一行数据当表头会把
      // 一条业务数据渲染成字段名。改为补一行空表头，数据行整体下移。
      const headerCells = rows[0] && rows[0].cells ? rows[0].cells : [];
      const hasHeaderRow = headerCells.length > 0 && Array.prototype.every.call(headerCells, (cell) => cell.tagName === 'TH');
      let md;
      if (hasHeaderRow) {
        md = [lines[0], sep].concat(lines.slice(1)).join('\\n');
      } else {
        const blankHeader = '| ' + Array.from({ length: width }, () => ' ').join(' | ') + ' |';
        md = [blankHeader, sep].concat(lines).join('\\n');
      }
      if (rows.length > MAX_TABLE_ROWS) {
        md += '\\n…（表格共 ' + rows.length + ' 行，此处显示前 ' + MAX_TABLE_ROWS + ' 行）';
      }
      return md;
    } catch { return ''; }
  };

  const collect = (doc, framePrefix, out, stats) => {
    if (!doc || !doc.body) return;
    const BLOCK_SELECTOR = 'h1,h2,h3,h4,h5,h6,p,li,pre,blockquote,figcaption,dd,summary,table';
    let nodes = [];
    try { nodes = Array.prototype.slice.call(doc.querySelectorAll(BLOCK_SELECTOR)); } catch { nodes = []; }
    const nodeSet = new Set(nodes);
    const isNested = (el) => {
      let parent = el.parentElement;
      while (parent) {
        if (nodeSet.has(parent)) return true;
        parent = parent.parentElement;
      }
      return false;
    };

    let stack = [];
    const seen = new Set();
    const pushBlock = (entry) => {
      if (out.length >= MAX_BLOCKS * 2) return;
      // 整段比对，不做前缀截断：模板化列表（"备注一：…" / "备注二：…"）前 80 字符
      // 往往相同，截断会把不同段落误判成重复而整段丢掉。
      if (entry.text && seen.has(entry.text)) { stats.duplicates += 1; return; }
      seen.add(entry.text);
      out.push(entry);
    };

    for (const el of nodes) {
      if (isSkipped(el)) { stats.skipped += 1; continue; }
      if (!isVisible(el)) { stats.hidden += 1; continue; }
      if (isNested(el)) continue;
      const tag = el.tagName.toLowerCase();
      const headingMatch = /^h([1-6])$/.exec(tag);
      if (headingMatch) {
        const level = Number(headingMatch[1]);
        const text = normalize(el.innerText || el.textContent || '').slice(0, 200);
        if (!text) continue;
        stack = stack.filter((item) => item.level < level);
        pushBlock({ tag, level, headingPath: stack.map((item) => item.text), text, anchor: cssPath(el), frame: framePrefix || undefined });
        stack.push({ level, text });
        continue;
      }
      if (tag === 'table') {
        const md = tableToMarkdown(el);
        if (!md) continue;
        pushBlock({ tag: 'table', headingPath: stack.map((item) => item.text), text: md, anchor: cssPath(el), frame: framePrefix || undefined });
        continue;
      }
      // <pre> 保留缩进（走 preserveWhitespace），其余块压平空白
      const text = tag === 'pre' ? preserveWhitespace(el.innerText || '') : normalize(el.innerText || '');
      if (text.length < MIN_TEXT) continue;
      pushBlock({ tag, headingPath: stack.map((item) => item.text), text, anchor: cssPath(el), frame: framePrefix || undefined });
    }

    // 兜底：整页都是 div 堆砌（SPA 常见），语义标签一个都命中不到
    const collectedChars = out.reduce((sum, item) => sum + item.text.length, 0);
    if (collectedChars < 300) {
      let divs = [];
      try { divs = Array.prototype.slice.call(doc.querySelectorAll('div, section, article, main')); } catch { divs = []; }
      for (const el of divs) {
        if (out.length >= MAX_BLOCKS * 2) break;
        if (isSkipped(el) || !isVisible(el)) continue;
        if (el.querySelector('div, section, article, p, li, ul, ol, table, h1, h2, h3, h4, h5, h6')) continue;
        const text = normalize(el.innerText || '');
        if (text.length < 20) continue;
        pushBlock({ tag: 'div', headingPath: [], text, anchor: cssPath(el), frame: framePrefix || undefined });
      }
      stats.fallback = true;
    }
  };

  const blocks = [];
  const stats = { hidden: 0, skipped: 0, duplicates: 0, fallback: false };
  collect(document, '', blocks, stats);

  // 同源 iframe 下一层：内网后台（OA/ERP）常把正文整个放进 iframe，
  // 不下探的话模型只能看到一层空壳。跨域帧读不到，如实计数。
  const frames = { total: 0, sameOrigin: 0, crossOrigin: 0 };
  try {
    const frameEls = Array.prototype.slice.call(document.querySelectorAll('iframe'));
    frames.total = frameEls.length;
    for (const el of frameEls) {
      let frameDoc = null;
      try { frameDoc = el.contentDocument; } catch { frameDoc = null; }
      if (!frameDoc) { frames.crossOrigin += 1; continue; }
      frames.sameOrigin += 1;
      if (!frameDoc.body) continue;
      collect(frameDoc, cssPath(el) || 'iframe', blocks, stats);
    }
  } catch { /* 读不到就只回主文档 */ }

  // 预算裁剪：块数 / 总字符双上限。最后一块放不下时截断而不是整块丢弃，
  // 因为「半段正文」对模型仍有价值，而「整块消失」会制造内容空洞。
  const out = [];
  let totalChars = 0;
  let truncated = false;
  for (const block of blocks) {
    if (out.length >= MAX_BLOCKS) { truncated = true; break; }
    const room = MAX_CHARS - totalChars;
    if (room <= 0) { truncated = true; break; }
    if (block.text.length > room) {
      if (room >= 300) {
        out.push({
          index: out.length,
          tag: block.tag,
          level: block.level,
          headingPath: block.headingPath,
          text: block.text.slice(0, room),
          chars: room,
          anchor: block.anchor,
          frame: block.frame,
        });
        totalChars += room;
      }
      truncated = true;
      break;
    }
    out.push({
      index: out.length,
      tag: block.tag,
      level: block.level,
      headingPath: block.headingPath,
      text: block.text,
      chars: block.text.length,
      anchor: block.anchor,
      frame: block.frame,
    });
    totalChars += block.text.length;
  }

  return {
    url: location.href,
    title: document.title || '',
    blocks: out,
    outline: out
      .filter((item) => item.level)
      .slice(0, 60)
      .map((item) => ({ level: item.level, text: item.text.slice(0, 120), index: item.index })),
    totalChars,
    totalBlocks: out.length,
    truncated,
    frames,
    stats,
    elapsedMs: Date.now() - startedAt,
  };
})()
`;
}

module.exports = { buildPageBlocksScript };
