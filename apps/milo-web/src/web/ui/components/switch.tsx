import { cn } from "@/web/lib/utils";

export type SwitchProps = {
	checked: boolean;
	onCheckedChange?: (checked: boolean) => void;
	disabled?: boolean;
	className?: string;
	"aria-label"?: string;
};

// iOS proportions: 44x26 track, 22px thumb, system green #34c759.
export function Switch({ checked, onCheckedChange, disabled, className, ...aria }: SwitchProps) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			aria-label={aria["aria-label"]}
			disabled={disabled}
			onClick={() => onCheckedChange?.(!checked)}
			className={cn(
				"relative inline-flex h-[26px] w-[44px] shrink-0 items-center rounded-full outline-none transition-colors duration-200 focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-40",
				checked ? "bg-[#34c759]" : "bg-black/15 dark:bg-white/25",
				className,
			)}
		>
			<span
				className={cn(
					"pointer-events-none block size-[22px] rounded-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.25)] transition-transform duration-200 ease-out",
					checked ? "translate-x-[20px]" : "translate-x-[2px]",
				)}
			/>
		</button>
	);
}
