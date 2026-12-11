/**
 * Defaults and product-facing strings.
 *
 * Everything here is overridable: the browser shell is a reusable component, so brand,
 * shortcuts, search engine and copy belong to the host app, not to the package.
 */

import { createBooleanPreference } from "./preferences.ts";

export const DEFAULT_PANEL_STORAGE_KEY = "agent-browser:panel";
export { DEFAULT_SEARCH_BASE } from "../src/core/omnibox.ts";

/** AI may read page content. Off by default: the browser carries the user's logged-in sessions. */
export const aiReadPreference = createBooleanPreference({
	storageKey: "agent-browser:ai-read",
	eventName: "agent-browser:ai-read-changed",
	defaultValue: false,
});

/** AI may reveal a collapsed panel. On by default: it only affects automatic recovery. */
export const autoRevealPreference = createBooleanPreference({
	storageKey: "agent-browser:auto-reveal",
	eventName: "agent-browser:auto-reveal-changed",
	defaultValue: true,
});

export interface BrowserLabels {
	addressPlaceholder: string;
	back: string;
	forward: string;
	reload: string;
	home: string;
	maximize: string;
	restore: string;
	openExternal: string;
	closeBrowser: string;
	resizePanel: string;
	toggleOpen: string;
	toggleClose: string;
	aiLabel: string;
	aiReadOn: string;
	aiReadOff: string;
	newTab: string;
	closeTab: string;
	closeAll: string;
	closeAllConfirmTitle: string;
	closeAllConfirmDescription: string;
	closeAllConfirmAction: string;
	cancel: string;
	pageUntitled: string;
	loadFailed: string;
	newTabTitle: string;
	newTabSearchPlaceholder: string;
	newTabSearchLabel: string;
	newTabEnterHint: string;
	newTabFooter: string;
	newTabFooterShortcut: string;
	newTabFooterAddress: string;
	contextBarAiOff: string;
	contextBarAiOffHint: string;
	contextBarEnable: string;
	contextBarTitle: string;
	contextBarUntitled: string;
	contextBarChars: string;
	contextBarSections: string;
	contextBarUnknownSize: string;
	contextBarAddress: string;
	contextBarStructure: string;
	contextBarNoSections: string;
	contextBarNote: string;
}

export const DEFAULT_LABELS: BrowserLabels = {
	addressPlaceholder: "搜索或输入网址",
	back: "后退",
	forward: "前进",
	reload: "刷新",
	home: "主页",
	maximize: "铺满窗口",
	restore: "还原侧栏",
	openExternal: "在系统浏览器中打开",
	closeBrowser: "关闭浏览器",
	resizePanel: "拖动调整浏览器宽度",
	toggleOpen: "打开内置浏览器",
	toggleClose: "收起内置浏览器",
	aiLabel: "AI",
	aiReadOn: "AI 可读取本页（点击关闭）",
	aiReadOff: "AI 读取已关闭（点击开启）",
	newTab: "新建标签页",
	closeTab: "关闭标签页",
	closeAll: "关闭全部标签",
	closeAllConfirmTitle: "关闭全部标签？",
	closeAllConfirmDescription: "标签里未提交的内容会一起丢失。",
	closeAllConfirmAction: "全部关闭",
	cancel: "取消",
	pageUntitled: "未命名页面",
	loadFailed: "页面加载失败",
	newTabTitle: "新标签页",
	newTabSearchPlaceholder: "搜索或输入网址",
	newTabSearchLabel: "搜索或输入网址",
	newTabEnterHint: "Enter",
	newTabFooter: "AI 可直接打开网页、填表、读正文",
	newTabFooterShortcut: "新建",
	newTabFooterAddress: "地址栏",
	contextBarAiOff: "AI 未开启",
	contextBarAiOffHint: "开启后可查看本页并交给助手",
	contextBarEnable: "开启 →",
	contextBarTitle: "浏览器",
	contextBarUntitled: "未命名页面",
	contextBarChars: "字符",
	contextBarSections: "节",
	contextBarUnknownSize: "体量未知",
	contextBarAddress: "地址",
	contextBarStructure: "结构",
	contextBarNoSections: "未识别到章节",
	contextBarNote: "这里只显示页面元信息（标题、体量、结构）。正文由助手按需读取；关闭上方 AI 开关后，助手无法读取或操作本页。",
};

export interface NewTabShortcut {
	label: string;
	url: string;
	hint?: string;
}

/** Optional brand block on the new-tab page. Without a logo the page renders a generic globe. */
export interface NewTabBranding {
	logoSrc?: string;
	name?: string;
	ariaLabel?: string;
}
