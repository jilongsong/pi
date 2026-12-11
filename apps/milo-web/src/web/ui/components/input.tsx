import type { ComponentProps } from "react";
import { cn } from "@/web/lib/utils";

export function Input({ className, ...props }: ComponentProps<"input">) {
	return (
		<input
			data-slot="input"
			className={cn(
				"h-9 w-full rounded-[10px] border border-input bg-card/50 px-3 text-[14px] outline-none backdrop-blur-xl transition-[border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50",
				className,
			)}
			{...props}
		/>
	);
}
