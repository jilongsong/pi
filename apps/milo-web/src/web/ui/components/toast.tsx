import * as ToastPrimitive from "@radix-ui/react-toast";
import { X } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/web/lib/utils";

function ToastProvider(props: ComponentProps<typeof ToastPrimitive.Provider>) {
	return <ToastPrimitive.Provider {...props} />;
}

function ToastViewport({ className, ...props }: ComponentProps<typeof ToastPrimitive.Viewport>) {
	return (
		<ToastPrimitive.Viewport
			className={cn(
				"fixed bottom-4 right-4 z-[60] flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2 outline-none",
				className,
			)}
			{...props}
		/>
	);
}

function Toast({ className, ...props }: ComponentProps<typeof ToastPrimitive.Root>) {
	return (
		<ToastPrimitive.Root
			className={cn(
				"pointer-events-auto flex w-full items-start gap-3 rounded-2xl border border-border bg-popover/95 p-3.5 pl-4 pr-2.5 shadow-[0_1px_2px_rgb(0_0_0/0.05),0_24px_60px_-20px_rgb(0_0_0/0.45)] backdrop-blur-2xl",
				"data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom-3",
				"data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-right-4",
				className,
			)}
			{...props}
		/>
	);
}

function ToastTitle({ className, ...props }: ComponentProps<typeof ToastPrimitive.Title>) {
	return <ToastPrimitive.Title className={cn("text-[13px] font-semibold", className)} {...props} />;
}

function ToastDescription({ className, ...props }: ComponentProps<typeof ToastPrimitive.Description>) {
	return (
		<ToastPrimitive.Description
			className={cn("mt-0.5 text-[12px] leading-5 text-muted-foreground", className)}
			{...props}
		/>
	);
}

function ToastAction({ className, ...props }: ComponentProps<typeof ToastPrimitive.Action>) {
	return (
		<ToastPrimitive.Action
			className={cn(
				"mt-2 inline-flex h-7 items-center rounded-lg border border-border bg-card/60 px-2.5 text-[12px] font-medium transition-colors hover:bg-card",
				className,
			)}
			{...props}
		/>
	);
}

function ToastClose({ className, ...props }: ComponentProps<typeof ToastPrimitive.Close>) {
	return (
		<ToastPrimitive.Close
			className={cn(
				"grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground",
				className,
			)}
			{...props}
		>
			<X className="size-3.5" />
			<span className="sr-only">关闭</span>
		</ToastPrimitive.Close>
	);
}

export { Toast, ToastAction, ToastClose, ToastDescription, ToastProvider, ToastTitle, ToastViewport };
