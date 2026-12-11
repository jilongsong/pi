/**
 * 页面块检索：把「整页块」裁成「这一问该看的几段」。
 *
 * 为什么单独成模块，而不是塞进 desktop-browser.ts：
 *   ① 纯函数、无 IO，可以直接单测（排序、预算、边界都不需要 Electron）；
 *   ② 「网页 → 产物」「跨标签对比」以后要复用同一套选块口径，不能各写一份；
 *   ③ 工具文件已经很长，检索策略混进去会让人误以为它属于桥接层。
 *
 * 分词策略（不引入第三方分词器）：
 *   - 中文按 2-gram：不依赖词典，对「空压机」「能耗强度」这类复合词的召回足够；
 *   - 英文 / 数字按词；
 *   - 标题路径参与打分并加权 —— 正文段落往往不提章节名，但章节名恰恰是意图所在。
 *
 * 边界：本模块只做「选哪几块」，不做任何读取/授权判断。授权在 bridge 闸上，
 * 这里拿到的块已经是「用户授权后可读」的内容。
 */

/** 页面块（与 browser-panel.cjs 的 buildPageBlocksScript 输出对齐） */
export interface PageBlock {
	index: number;
	tag: string;
	text: string;
	chars: number;
	headingPath: string[];
	anchor: string | null;
	/** 来自同源 iframe 时，这里是该 iframe 的选择器 */
	frame?: string;
	/** 标题块才有（1-6） */
	level?: number;
}

export interface RankedBlock {
	block: PageBlock;
	score: number;
}

export interface SelectReadOptions {
	blocks: PageBlock[];
	/** 自然语言或关键词；为空则按顺序读 */
	query?: string;
	/** 顺序读的起始块下标 */
	start?: number;
	/** 最多返回几块 */
	count?: number;
	/** 总字符预算 */
	maxChars?: number;
}

export type ReadMode = "query" | "sequential";

export interface SelectReadResult {
	mode: ReadMode;
	blocks: PageBlock[];
	/** 还有后续块时给出下一次顺序读的起点；没有则 null */
	nextStart: number | null;
	/** 因为块数或字符预算没读完 */
	truncated: boolean;
	usedChars: number;
	/** query 没命中任何块，已退化为顺序读 */
	fallback: boolean;
}

export const DEFAULT_READ_COUNT = 5;
export const MAX_READ_COUNT = 12;
export const DEFAULT_READ_CHARS = 6_000;
export const MIN_READ_CHARS = 1_000;
export const MAX_READ_CHARS = 20_000;

/** 中文（含扩展 A）+ 英文数字 */
const CJK_RUN = /[\u3400-\u4dbf\u4e00-\u9fff]+/g;
const WORD_RUN = /[a-z0-9][a-z0-9_\-.]*/g;

/**
 * 分词：中文 2-gram + 英文词。
 * 单字中文片段保留单字（「阀」「泵」这类单字词在工业文档里很常见）。
 */
export function tokenize(input: string | null | undefined): string[] {
	const text = String(input ?? "").toLowerCase();
	if (!text) return [];
	const tokens: string[] = [];

	for (const match of text.matchAll(CJK_RUN)) {
		const run = match[0];
		if (run.length === 1) {
			tokens.push(run);
			continue;
		}
		for (let i = 0; i < run.length - 1; i += 1) tokens.push(run.slice(i, i + 2));
	}

	for (const match of text.matchAll(WORD_RUN)) {
		// 单个字母噪声太大（列表项符号、编号），至少两个字符才收
		if (match[0].length >= 2) tokens.push(match[0]);
	}

	return tokens;
}

interface DocTerms {
	block: PageBlock;
	tf: Map<string, number>;
	length: number;
}

/** BM25 参数：沿用常见取值，块级文档长度差异不大，不需要额外调 */
const BM25_K1 = 1.2;
const BM25_B = 0.75;
/** 标题命中的额外权重：等价于把标题重复计入词频 */
const HEADING_BOOST = 2;
/**
 * 参与打分的单块文本上限。
 *
 * 一个超大表格块可能有几万字，全量分词会生成同量级的 2-gram，
 * 单次调用能多花几百毫秒到数秒（且这些 token 对相关性几乎无贡献）。
 * 截断只影响「参与打分的那部分」，返回给模型的内容仍是完整块。
 */
const SCORING_TEXT_LIMIT = 4_000;

/**
 * 按相关性给块打分（BM25）。
 *
 * 返回只含 score > 0 的块，按分数降序；调用方负责恢复文档顺序（顺序对模型理解很重要）。
 */
export function rankBlocks(blocks: PageBlock[], query: string): RankedBlock[] {
	const queryTokens = [...new Set(tokenize(query))];
	if (!blocks.length || !queryTokens.length) return [];

	const docs: DocTerms[] = blocks.map((block) => {
		const bodyTokens = tokenize(block.text.slice(0, SCORING_TEXT_LIMIT));
		const headingTokens = tokenize(Array.isArray(block.headingPath) ? block.headingPath.join(" ") : "");
		const tf = new Map<string, number>();
		for (const token of bodyTokens) tf.set(token, (tf.get(token) ?? 0) + 1);
		for (const token of headingTokens) tf.set(token, (tf.get(token) ?? 0) + HEADING_BOOST);
		return { block, tf, length: bodyTokens.length + headingTokens.length * HEADING_BOOST };
	});

	const totalLength = docs.reduce((sum, doc) => sum + doc.length, 0);
	const avgLength = docs.length > 0 ? totalLength / docs.length : 0;

	const documentFrequency = new Map<string, number>();
	for (const token of queryTokens) {
		let df = 0;
		for (const doc of docs) if (doc.tf.has(token)) df += 1;
		documentFrequency.set(token, df);
	}

	const ranked: RankedBlock[] = [];
	for (const doc of docs) {
		let score = 0;
		for (const token of queryTokens) {
			const tf = doc.tf.get(token);
			if (!tf) continue;
			const df = documentFrequency.get(token) ?? 0;
			// 加 1 的平滑：df=0 时不会出现 log(1)=0 以外的异常，df=全部时仍保留正权重
			const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
			const norm = avgLength > 0 ? doc.length / avgLength : 1;
			score += idf * ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * norm)));
		}
		if (score > 0) ranked.push({ block: doc.block, score });
	}

	return ranked.sort((left, right) => right.score - left.score);
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
	const num = Number(value);
	if (!Number.isFinite(num)) return fallback;
	return Math.min(max, Math.max(min, Math.floor(num)));
}

/**
 * 选出本次要交给模型的块。
 *
 * 两个硬约束：
 *   - **保序**：相关性只决定「选哪几块」，输出仍按原文顺序 —— 打乱顺序会让模型把
 *     因果、步骤、前后引用读反；
 *   - **有预算**：块数和总字符双上限，超了就截断最后一块，
 *     而不是悄悄丢掉（截断要能从返回里看出来）。
 *
 * query 一个块都没命中时退化为顺序读（fallback=true）：用户问「总结这一页」时，
 * 相关性检索本来就不该有命中，这时候给空结果是错的。
 */
export function selectReadBlocks(options: SelectReadOptions): SelectReadResult {
	const all = Array.isArray(options.blocks) ? options.blocks : [];
	const count = clampInt(options.count, DEFAULT_READ_COUNT, 1, MAX_READ_COUNT);
	const maxChars = clampInt(options.maxChars, DEFAULT_READ_CHARS, MIN_READ_CHARS, MAX_READ_CHARS);
	const query = String(options.query ?? "").trim();

	const mode: ReadMode = query ? "query" : "sequential";
	let fallback = false;
	let candidates: PageBlock[];

	if (query) {
		const ranked = rankBlocks(all, query);
		if (ranked.length === 0) {
			// 没有命中：退化为顺序读，让模型至少拿到开头
			fallback = true;
			candidates = all.slice().sort((left, right) => left.index - right.index);
		} else {
			candidates = ranked
				.slice(0, count)
				.map((item) => item.block)
				.sort((left, right) => left.index - right.index);
		}
	} else {
		const start = clampInt(options.start, 0, 0, Number.MAX_SAFE_INTEGER);
		candidates = all.filter((block) => block.index >= start).sort((left, right) => left.index - right.index);
	}

	const picked: PageBlock[] = [];
	let usedChars = 0;
	let truncated = false;

	for (const block of candidates) {
		if (picked.length >= count) {
			truncated = true;
			break;
		}
		const room = maxChars - usedChars;
		if (room <= 0) {
			truncated = true;
			break;
		}
		const text = String(block.text ?? "");
		if (text.length > room) {
			// 留一半以上才值得截：太短的一段失去上下文，不如让模型用 nextStart 重新取
			if (room >= 300) {
				picked.push({ ...block, text: text.slice(0, room), chars: room });
				usedChars += room;
			}
			truncated = true;
			break;
		}
		picked.push({ ...block, text, chars: text.length });
		usedChars += text.length;
	}

	const lastIndex = picked.length > 0 ? picked[picked.length - 1].index : null;
	const hasMore = lastIndex != null && all.some((block) => block.index > lastIndex);

	return {
		mode,
		blocks: picked,
		// 只有「顺序读」才有下一段语义。检索模式下 picked 是相关性 top-K，中间那些块
		// 是被跳过的——给出 nextStart 会让模型以为「前面已经读过」，续读反而漏内容。
		// 需要完整阅读时由调用方引导模型从 start=0 顺序重读。
		nextStart: mode === "sequential" && hasMore && lastIndex != null ? lastIndex + 1 : null,
		truncated,
		usedChars,
		fallback,
	};
}
