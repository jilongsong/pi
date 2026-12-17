// Assistant prose as Markdown, rendered by react-markdown + remark-gfm.
// Raw HTML is not enabled, so model output never becomes markup; link targets
// are restricted to http(s)/mailto/anchors and open in a new tab.
import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CodeBlock, readFence } from "./CodeBlock.tsx";

/** Above this, parse cost and DOM churn beat the benefit; show plain text instead. */
export const MAX_MARKDOWN_LENGTH = 30_000;

const SAFE_HREF = /^(https?:|mailto:|#|\/)/i;

export function safeUrl(url: string): string {
	return SAFE_HREF.test(url) || url.startsWith("data:image/") ? url : "";
}

export const markdownComponents: Components = {
	// A fenced block is not just <pre>: it carries a language and a copy button,
	// and its content is highlighted before it reaches the DOM.
	pre({ children }) {
		const { code, language } = readFence(children);
		return <CodeBlock code={code} language={language} />;
	},
	a({ href, children }) {
		return (
			<a href={href} target="_blank" rel="noreferrer noopener">
				{children}
			</a>
		);
	},
	img({ src, alt }) {
		return <img src={src} alt={alt ?? ""} loading="lazy" />;
	},
};

export const markdownPlugins = [remarkGfm];

/**
 * Memoized: a streaming turn re-renders on every delta, but only its last block
 * changes. Completed prose keeps the same text and must not be re-parsed.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
	if (text.length > MAX_MARKDOWN_LENGTH) {
		return <p className="whitespace-pre-wrap break-words text-[14px] leading-[22px]">{text}</p>;
	}
	return (
		<div className="md">
			<ReactMarkdown remarkPlugins={markdownPlugins} urlTransform={safeUrl} components={markdownComponents}>
				{text}
			</ReactMarkdown>
		</div>
	);
});
