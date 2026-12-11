import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/web/lib/utils";

const badge = cva(
	"inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium leading-5",
	{
		variants: {
			variant: {
				primary: "bg-primary/12 text-primary",
				neutral: "bg-secondary text-secondary-foreground",
				success: "bg-[#34c759]/16 text-[#1d7a34] dark:text-[#4cd964]",
				warning: "bg-[#ff9500]/16 text-[#9a5b00] dark:text-[#ffb340]",
				danger: "bg-destructive/12 text-destructive",
				outline: "border border-border text-muted-foreground",
			},
		},
		defaultVariants: { variant: "primary" },
	},
);

export type BadgeProps = ComponentProps<"span"> & VariantProps<typeof badge>;

export function Badge({ className, variant, ...props }: BadgeProps) {
	return <span className={cn(badge({ variant }), className)} {...props} />;
}
