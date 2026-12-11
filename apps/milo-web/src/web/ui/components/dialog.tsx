import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/web/lib/utils";

// Centering uses a fixed translate; the entrance animation lives on the inner
// card so the two transforms never fight.
function Dialog(props: ComponentProps<typeof DialogPrimitive.Root>) {
	return <DialogPrimitive.Root {...props} />;
}

function DialogTrigger(props: ComponentProps<typeof DialogPrimitive.Trigger>) {
	return <DialogPrimitive.Trigger {...props} />;
}

function DialogClose(props: ComponentProps<typeof DialogPrimitive.Close>) {
	return <DialogPrimitive.Close {...props} />;
}

function DialogOverlay({ className, ...props }: ComponentProps<typeof DialogPrimitive.Overlay>) {
	return (
		<DialogPrimitive.Overlay
			className={cn("animate-overlay-in fixed inset-0 z-50 bg-black/35 backdrop-blur-[3px]", className)}
			{...props}
		/>
	);
}

function DialogContent({
	className,
	containerClassName,
	children,
	showClose = true,
	...props
}: ComponentProps<typeof DialogPrimitive.Content> & { showClose?: boolean; containerClassName?: string }) {
	return (
		<DialogPrimitive.Portal>
			<DialogOverlay />
			<DialogPrimitive.Content
				className={cn(
					"fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 outline-none",
					containerClassName,
				)}
				{...props}
			>
				<div
					className={cn(
						"animate-dialog-in relative rounded-[20px] border border-border bg-popover/95 p-6 text-popover-foreground shadow-[0_2px_4px_rgb(0_0_0/0.08),0_40px_90px_-24px_rgb(0_0_0/0.45)] backdrop-blur-2xl",
						className,
					)}
				>
					{children}
					{showClose ? (
						<DialogPrimitive.Close className="absolute right-4 top-4 grid size-7 place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40">
							<X className="size-4" />
							<span className="sr-only">鍏抽棴</span>
						</DialogPrimitive.Close>
					) : null}
				</div>
			</DialogPrimitive.Content>
		</DialogPrimitive.Portal>
	);
}

function DialogHeader({ className, ...props }: ComponentProps<"div">) {
	return <div className={cn("flex flex-col gap-1.5 pr-8", className)} {...props} />;
}

function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
	return <DialogPrimitive.Title className={cn("text-[17px] font-semibold tracking-tight", className)} {...props} />;
}

function DialogDescription({ className, ...props }: ComponentProps<typeof DialogPrimitive.Description>) {
	return (
		<DialogPrimitive.Description
			className={cn("text-[13px] leading-6 text-muted-foreground", className)}
			{...props}
		/>
	);
}

function DialogFooter({ className, ...props }: ComponentProps<"div">) {
	return <div className={cn("mt-6 flex items-center justify-end gap-2", className)} {...props} />;
}

export {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogOverlay,
	DialogTitle,
	DialogTrigger,
};
