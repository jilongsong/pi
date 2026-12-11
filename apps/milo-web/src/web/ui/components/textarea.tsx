import type { ComponentProps } from "react";
import { cn } from "@/web/lib/utils";

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
	return (
		<textarea
			data-slot="textarea"
			className={cn(
				"min-h-20 w-full resize-none rounded-xl border border-input bg-card/50 px-3 py-2.5 text-[14px] leading-6 outline-none backdrop-blur-xl transition-[border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50",
				className,
			)}
			{...props}
		/>
	);
}
