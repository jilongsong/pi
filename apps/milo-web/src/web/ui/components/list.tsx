import type { ReactNode } from "react";
import { cn } from "@/web/lib/utils";

export type ListGroupProps = {
	title?: string;
	footer?: string;
	children: ReactNode;
	className?: string;
};

/** An iOS settings group: hairline-separated rows in one rounded surface. */
export function ListGroup({ title, footer, children, className }: ListGroupProps) {
	return (
		<div className={className}>
			{title ? (
				<div className="mb-1.5 px-4 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
					{title}
				</div>
			) : null}
			<div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card/55 backdrop-blur-2xl">
				{children}
			</div>
			{footer ? <p className="mt-1.5 px-4 text-[11px] leading-4 text-muted-foreground">{footer}</p> : null}
		</div>
	);
}

export type ListItemProps = {
	title: string;
	subtitle?: string;
	leading?: ReactNode;
	trailing?: ReactNode;
	onClick?: () => void;
	className?: string;
};

export function ListItem({ title, subtitle, leading, trailing, onClick, className }: ListItemProps) {
	const Element = onClick ? "button" : "div";
	return (
		<Element
			{...(onClick ? { type: "button" as const, onClick } : {})}
			className={cn(
				"flex w-full items-center gap-3 px-4 py-2.5 text-left",
				onClick ? "transition-colors hover:bg-secondary/50" : undefined,
				className,
			)}
		>
			{leading ? <span className="shrink-0 text-muted-foreground">{leading}</span> : null}
			<div className="min-w-0 flex-1">
				<div className="truncate text-[14px]">{title}</div>
				{subtitle ? <div className="truncate text-[12px] text-muted-foreground">{subtitle}</div> : null}
			</div>
			{trailing ? <span className="shrink-0 text-[13px] text-muted-foreground">{trailing}</span> : null}
		</Element>
	);
}
