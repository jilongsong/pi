import * as MenuPrimitive from "@radix-ui/react-dropdown-menu";
import { Check, ChevronRight } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/web/lib/utils";

const panel =
	"z-50 min-w-[10rem] overflow-hidden rounded-xl border border-border bg-popover/95 p-1 text-popover-foreground shadow-[0_1px_2px_rgb(0_0_0/0.05),0_18px_48px_-16px_rgb(0_0_0/0.35)] backdrop-blur-2xl";

const animation =
	"data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95";

const item =
	"relative flex h-8 select-none items-center gap-2 rounded-lg px-2 text-[13px] outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-45 data-[highlighted]:bg-selected data-[highlighted]:text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0";

function DropdownMenu(props: ComponentProps<typeof MenuPrimitive.Root>) {
	return <MenuPrimitive.Root {...props} />;
}

function DropdownMenuTrigger(props: ComponentProps<typeof MenuPrimitive.Trigger>) {
	return <MenuPrimitive.Trigger {...props} />;
}

function DropdownMenuContent({ className, sideOffset = 6, ...props }: ComponentProps<typeof MenuPrimitive.Content>) {
	return (
		<MenuPrimitive.Portal>
			<MenuPrimitive.Content sideOffset={sideOffset} className={cn(panel, animation, className)} {...props} />
		</MenuPrimitive.Portal>
	);
}

function DropdownMenuItem({ className, inset, ...props }: ComponentProps<typeof MenuPrimitive.Item> & { inset?: boolean }) {
	return <MenuPrimitive.Item className={cn(item, inset && "pl-8", className)} {...props} />;
}

function DropdownMenuCheckboxItem({
	className,
	children,
	checked,
	...props
}: ComponentProps<typeof MenuPrimitive.CheckboxItem>) {
	return (
		<MenuPrimitive.CheckboxItem className={cn(item, "pl-8", className)} checked={checked} {...props}>
			<span className="absolute left-2 flex size-3.5 items-center justify-center">
				<MenuPrimitive.ItemIndicator>
					<Check className="size-3.5" />
				</MenuPrimitive.ItemIndicator>
			</span>
			{children}
		</MenuPrimitive.CheckboxItem>
	);
}

function DropdownMenuLabel({ className, ...props }: ComponentProps<typeof MenuPrimitive.Label>) {
	return (
		<MenuPrimitive.Label
			className={cn("px-2 py-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground", className)}
			{...props}
		/>
	);
}

function DropdownMenuSeparator({ className, ...props }: ComponentProps<typeof MenuPrimitive.Separator>) {
	return <MenuPrimitive.Separator className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />;
}

function DropdownMenuShortcut({ className, ...props }: ComponentProps<"span">) {
	return (
		<span className={cn("ml-auto text-[11px] tracking-widest text-muted-foreground", className)} {...props} />
	);
}

function DropdownMenuSub(props: ComponentProps<typeof MenuPrimitive.Sub>) {
	return <MenuPrimitive.Sub {...props} />;
}

function DropdownMenuSubTrigger({ className, children, ...props }: ComponentProps<typeof MenuPrimitive.SubTrigger>) {
	return (
		<MenuPrimitive.SubTrigger
			className={cn(item, "data-[state=open]:bg-selected data-[state=open]:text-foreground", className)}
			{...props}
		>
			{children}
			<ChevronRight className="ml-auto size-3.5" />
		</MenuPrimitive.SubTrigger>
	);
}

function DropdownMenuSubContent({ className, ...props }: ComponentProps<typeof MenuPrimitive.SubContent>) {
	return (
		<MenuPrimitive.Portal>
			<MenuPrimitive.SubContent className={cn(panel, animation, className)} {...props} />
		</MenuPrimitive.Portal>
	);
}

export {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuShortcut,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
};
