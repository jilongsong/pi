// A fenced code block: its language, a copy button, and highlighted tokens.
//
// Unknown languages and blocks over the highlight cap render as plain text. The
// code is model output, so token classes (not HTML) are the only thing that
// reaches the DOM: no string from the model ever becomes markup.
import { Check, Copy } from "lucide-react";
import { Fragment, isValidElement, type ReactNode, useMemo, useState } from "react";
import { highlightCode, languageLabel, type HighlightToken } from "../lib/highlight.ts";

/** One tokenized run; shared with the preview pane's line-numbered renderer. */
export function CodeTokens({ tokens }: { tokens: HighlightToken[] }) {
	return (
		<>
			{tokens.map((token, index) =>
				token.className ? (
					<span key={index} className={token.className}>
						{token.text}
					</span>
				) : (
					<Fragment key={index}>{token.text}</Fragment>
				),
			)}
		</>
	);
}

function textOf(node: ReactNode): string {
	if (typeof node === "string") return node;
	if (typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(textOf).join("");
	if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
	return "";
}

/**
 * react-markdown hands `<pre>` one `<code class="language-x">` child. Reading it
 * here keeps the Markdown renderer free of hast internals.
 */
export function readFence(children: ReactNode): { code: string; language: string | null } {
	const first = Array.isArray(children) ? children[0] : children;
	if (!isValidElement<{ className?: string; children?: ReactNode }>(first)) {
		return { code: textOf(children), language: null };
	}
	const match = /(?:^|\s)language-([\w+#.-]+)/.exec(first.props.className ?? "");
	return { code: textOf(first.props.children), language: match?.[1] ?? null };
}

const COPY =
	"flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[10.5px] leading-4 text-muted-foreground " +
	"transition-colors hover:bg-secondary hover:text-foreground";

export function CodeBlock({ code, language }: { code: string; language: string | null }) {
	const tokens = useMemo(() => highlightCode(code, language), [code, language]);
	const [copied, setCopied] = useState(false);

	const copy = async (): Promise<void> => {
		try {
			await navigator.clipboard.writeText(code);
			setCopied(true);
			window.setTimeout(() => setCopied(false), 1200);
		} catch {
			// Clipboard is unavailable outside secure contexts; the button just does nothing.
		}
	};

	return (
		<div className="code-block">
			<div className="code-block-head">
				<span className="code-block-lang">{languageLabel(language) ?? "文本"}</span>
				<button type="button" onClick={() => void copy()} aria-label="复制代码" title="复制代码" className={COPY}>
					{copied ? <Check className="size-3" /> : <Copy className="size-3" />}
					{copied ? "已复制" : "复制"}
				</button>
			</div>
			<pre className="code-block-body">
				<code>{tokens ? <CodeTokens tokens={tokens} /> : code}</code>
			</pre>
		</div>
	);
}
