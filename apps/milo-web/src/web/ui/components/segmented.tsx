import type { ReactNode } from "react";
import { cn } from "@/web/lib/utils";

export type SegmentedOption<T extends string> = {
	value: T;
	label: string;
	icon?: ReactNode;
};

export type SegmentedProps<T extends string> = {
	value: T;
	onChange: (value: T) => void;
	options: SegmentedOption<T>[];
	className?: string;
	"aria-label"?: string;
};

// The iOS segmented control: a recessed track with a white raised selection.
export function Segmented<T extends string>({ value, onChange, options, className, ...aria }: SegmentedProps<T>) {
	return (
		<div
			role="tablist"
			aria-label={aria["aria-label"]}
			className={cn("inline-flex rounded-[10px] bg-black/[0.06] p-[2px] dark:bg-white/[0.08]", className)}
		>
			{options.map((option) => {
				const selected = option.value === value;
				return (
					<button
						key={option.value}
						type="button"
						role="tab"
						aria-selected={selected}
						onClick={() => onChange(option.value)}
						className={cn(
							"inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1 text-[13px] font-medium outline-none transition-all duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/40",
							selected
								? "bg-white text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)] dark:bg-white/[0.16]"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						{option.icon}
						{option.label}
					</button>
				);
			})}
		</div>
	);
}
