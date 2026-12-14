import { cn } from "@/web/lib/utils";

export type SwitchProps = {
	checked: boolean;
	onCheckedChange?: (checked: boolean) => void;
	disabled?: boolean;
	className?: string;
	/** `sm` keeps a dense row (a settings list) from carrying a control the size of its text block. */
	size?: "default" | "sm";
	"aria-label"?: string;
};

// iOS proportions: 44x26 track, 22px thumb, system green #34c759. `sm` scales
// both down by the same ratio (36x22 track, 18px thumb) so the motion still reads.
const SIZES = {
	default: { track: "h-[26px] w-[44px]", thumb: "size-[22px]", on: "translate-x-[20px]", off: "translate-x-[2px]" },
	sm: { track: "h-[22px] w-[36px]", thumb: "size-[18px]", on: "translate-x-[16px]", off: "translate-x-[2px]" },
} as const;

export function Switch({ checked, onCheckedChange, disabled, className, size = "default", ...aria }: SwitchProps) {
	const scale = SIZES[size];
	return (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			aria-label={aria["aria-label"]}
			disabled={disabled}
			onClick={() => onCheckedChange?.(!checked)}
			className={cn(
				"relative inline-flex shrink-0 items-center rounded-full outline-none transition-colors duration-200 focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-40",
				scale.track,
				checked ? "bg-[#34c759]" : "bg-black/15 dark:bg-white/25",
				className,
			)}
		>
			<span
				className={cn(
					"pointer-events-none block rounded-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.25)] transition-transform duration-200 ease-out",
					scale.thumb,
					checked ? scale.on : scale.off,
				)}
			/>
		</button>
	);
}
