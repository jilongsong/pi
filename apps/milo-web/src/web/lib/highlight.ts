// Syntax highlighting for fenced code and the preview pane.
//
// Only highlight.js core plus the languages this product actually shows are
// imported; the package's full entry carries every grammar and costs about a
// megabyte. Tokens come back as data, never as HTML: model output is untrusted,
// and the page's rule is that no string from the model becomes markup.
import { getLanguage, highlight, registerLanguage } from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

/** The parameter shape `registerLanguage` expects; the modules ship no types. */
type LanguageDefinition = Parameters<typeof registerLanguage>[1];

const LANGUAGES: Record<string, LanguageDefinition> = {
	bash,
	css,
	diff,
	go,
	javascript,
	json,
	markdown,
	python,
	rust,
	sql,
	typescript,
	xml,
	yaml,
};

for (const [name, definition] of Object.entries(LANGUAGES)) registerLanguage(name, definition);

/** Names people and models actually write, mapped onto a bundled grammar. */
const ALIASES: Record<string, string> = {
	js: "javascript",
	jsx: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	node: "javascript",
	ts: "typescript",
	tsx: "typescript",
	sh: "bash",
	shell: "bash",
	zsh: "bash",
	console: "bash",
	yml: "yaml",
	md: "markdown",
	html: "xml",
	htm: "xml",
	svg: "xml",
	vue: "xml",
	py: "python",
	rs: "rust",
	golang: "go",
	jsonc: "json",
	json5: "json",
	postgres: "sql",
	postgresql: "sql",
	mysql: "sql",
	sqlite: "sql",
	patch: "diff",
};

/** Labels shown in the block header when the language is known. */
const LABELS: Record<string, string> = {
	bash: "Bash",
	css: "CSS",
	diff: "Diff",
	go: "Go",
	javascript: "JavaScript",
	json: "JSON",
	markdown: "Markdown",
	python: "Python",
	rust: "Rust",
	sql: "SQL",
	typescript: "TypeScript",
	xml: "HTML",
	yaml: "YAML",
};

/** File extensions, for the preview pane, which has a name but no fence. */
const EXTENSIONS: Record<string, string> = {
	ts: "typescript",
	tsx: "typescript",
	mts: "typescript",
	cts: "typescript",
	js: "javascript",
	jsx: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	json: "json",
	jsonl: "json",
	json5: "json",
	md: "markdown",
	markdown: "markdown",
	css: "css",
	html: "xml",
	htm: "xml",
	svg: "xml",
	xml: "xml",
	sh: "bash",
	bash: "bash",
	zsh: "bash",
	py: "python",
	go: "go",
	rs: "rust",
	yaml: "yaml",
	yml: "yaml",
	sql: "sql",
	diff: "diff",
	patch: "diff",
};

/**
 * Past this size the tokenizer costs more than the color is worth: a long log is
 * something to scan, not to read, and the model itself already sends anything
 * over 30k as plain text.
 */
const MAX_HIGHLIGHT_CHARS = 40_000;

export type HighlightToken = { text: string; className: string | null };

/** Resolve what to highlight with; null means "show it plain". */
export function resolveLanguage(language: string | null | undefined): string | null {
	if (!language) return null;
	const name = language.toLowerCase();
	const resolved = ALIASES[name] ?? name;
	return getLanguage(resolved) ? resolved : null;
}

export function languageLabel(language: string | null | undefined): string | null {
	const resolved = resolveLanguage(language);
	if (!resolved) return language?.trim() || null;
	return LABELS[resolved] ?? resolved;
}

export function languageFromPath(path: string): string | null {
	const name = path.split(/[\\/]/).pop() ?? path;
	const extension = name.includes(".") ? (name.split(".").pop() ?? "").toLowerCase() : "";
	return EXTENSIONS[extension] ?? null;
}

/**
 * Flatten highlight.js's span tree into tokens that carry only their class
 * names. Sub-language markup nests spans; joining the classes keeps the rule
 * that inner text belongs to both.
 */
function flatten(node: Node, inherited: string | null, out: HighlightToken[]): void {
	for (const child of node.childNodes) {
		if (child.nodeType === Node.TEXT_NODE) {
			const text = child.textContent ?? "";
			if (text.length === 0) continue;
			const previous = out[out.length - 1];
			if (previous && previous.className === inherited) previous.text += text;
			else out.push({ text, className: inherited });
			continue;
		}
		if (child.nodeType !== Node.ELEMENT_NODE) continue;
		const own = (child as Element).className.trim();
		const className: string | null = own.length === 0 ? inherited : inherited ? `${inherited} ${own}` : own;
		flatten(child, className, out);
	}
}

/** Tokenized code, or null when the language is unknown or the block is too big. */
export function highlightCode(code: string, language: string | null | undefined): HighlightToken[] | null {
	const resolved = resolveLanguage(language);
	if (!resolved || code.length > MAX_HIGHLIGHT_CHARS) return null;
	const html = highlight(code, { language: resolved, ignoreIllegals: true }).value;
	const parsed = new DOMParser().parseFromString(html, "text/html");
	const tokens: HighlightToken[] = [];
	flatten(parsed.body, null, tokens);
	return tokens;
}

/** The same tokens split at newlines, for a renderer that draws line numbers. */
export function highlightLines(code: string, language: string | null | undefined): HighlightToken[][] | null {
	const tokens = highlightCode(code, language);
	if (!tokens) return null;
	const lines: HighlightToken[][] = [[]];
	for (const token of tokens) {
		const parts = token.text.split("\n");
		for (const [index, part] of parts.entries()) {
			if (index > 0) lines.push([]);
			if (part.length > 0) lines[lines.length - 1]?.push({ text: part, className: token.className });
		}
	}
	return lines;
}
