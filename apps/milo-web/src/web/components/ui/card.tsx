import type { ComponentProps } from "react";
import { cn } from "@/web/lib/utils";

function Card({ className, ...props }: ComponentProps<"div">) {
	return (
		<div
			data-slot="card"
			className={cn("glass-surface rounded-xl text-card-foreground", className)}
			{...props}
		/>
	);
}

function CardHeader({ className, ...props }: ComponentProps<"div">) {
	return <div data-slot="card-header" className={cn("flex flex-col gap-1 px-4 pt-3", className)} {...props} />;
}

function CardTitle({ className, ...props }: ComponentProps<"div">) {
	return <div data-slot="card-title" className={cn("text-sm font-semibold tracking-tight", className)} {...props} />;
}

function CardContent({ className, ...props }: ComponentProps<"div">) {
	return <div data-slot="card-content" className={cn("px-4 py-3", className)} {...props} />;
}

function CardFooter({ className, ...props }: ComponentProps<"div">) {
	return <div data-slot="card-footer" className={cn("flex items-center px-4 pb-3", className)} {...props} />;
}

export { Card, CardContent, CardFooter, CardHeader, CardTitle };
