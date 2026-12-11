import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/web/lib/utils";

// A bottom sheet is a dialog anchored to the bottom edge: same focus trap and
// Esc handling, plus the iOS grab handle.
function Sheet(props: ComponentProps<typeof DialogPrimitive.Root>) {
	return <DialogPrimitive.Root {...props} />;
}

function SheetTrigger(props: ComponentProps<typeof DialogPrimitive.Trigger>) {
	return <DialogPrimitive.Trigger {...props} />;
}

function SheetClose(props: ComponentProps<typeof DialogPrimitive.Close>) {
	return <DialogPrimitive.Close {...props} />;
}

type SheetContentProps = {
	children: ReactNode;
	className?: string;
	/** Accessible name, required because there is no visible title for a bare sheet. */
	title: string;
	description?: string;
};

function SheetContent({ children, className, title, description }: SheetContentProps) {
	return (
		<DialogPrimitive.Portal>
			<DialogPrimitive.Overlay className="animate-overlay-in fixed inset-0 z-50 bg-black/35 backdrop-blur-[3px]" />
			<DialogPrimitive.Content
				className={cn(
					"animate-sheet-in fixed inset-x-0 bottom-0 z-50 mx-auto w-full max-w-lg outline-none",
					className,
				)}
			>
				<div className="max-h-[85vh] overflow-y-auto rounded-t-[26px] border border-b-0 border-border bg-popover/95 pb-6 backdrop-blur-2xl">
					<div aria-hidden className="mx-auto mb-4 mt-2.5 h-1 w-9 rounded-full bg-black/15 dark:bg-white/25" />
					<DialogPrimitive.Title className="px-5 text-[16px] font-semibold tracking-tight">
						{title}
					</DialogPrimitive.Title>
					{description ? (
						<DialogPrimitive.Description className="mt-1 px-5 text-[13px] text-muted-foreground">
							{description}
						</DialogPrimitive.Description>
					) : null}
					<div className="mt-4">{children}</div>
				</div>
			</DialogPrimitive.Content>
		</DialogPrimitive.Portal>
	);
}

export { Sheet, SheetClose, SheetContent, SheetTrigger };
