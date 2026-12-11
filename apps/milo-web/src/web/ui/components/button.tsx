import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/web/lib/utils";

// Apple sizing: 28 / 32 / 40 px tall, 10px radius, 13px label.
const button = cva(
	"inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap font-medium outline-none transition-[background-color,box-shadow,filter,transform] duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/40 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
	{
		variants: {
			variant: {
				primary: "bg-primary text-primary-foreground shadow-[0_1px_2px_rgb(0_0_0/0.12)] hover:brightness-110",
				secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/75",
				outline: "border border-border bg-card/60 backdrop-blur-xl hover:bg-card/85",
				ghost: "hover:bg-secondary/70",
				destructive: "bg-destructive text-destructive-foreground hover:brightness-110",
				link: "text-primary underline-offset-4 hover:underline",
			},
			size: {
				sm: "h-7 rounded-lg px-2.5 text-[12px]",
				md: "h-8 rounded-[10px] px-3.5 text-[13px]",
				lg: "h-10 rounded-xl px-5 text-[14px]",
				icon: "size-8 rounded-full",
				"icon-lg": "size-10 rounded-full",
			},
		},
		defaultVariants: {
			variant: "primary",
			size: "md",
		},
	},
);

export type ButtonProps = ComponentProps<"button"> &
	VariantProps<typeof button> & {
		asChild?: boolean;
	};

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
	const Component = asChild ? Slot : "button";
	return <Component className={cn(button({ variant, size }), className)} {...props} />;
}

export { button as buttonVariants };
