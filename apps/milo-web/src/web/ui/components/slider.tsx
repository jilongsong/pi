import { cn } from "@/web/lib/utils";

export type SliderProps = {
	value: number;
	onChange?: (value: number) => void;
	min?: number;
	max?: number;
	step?: number;
	disabled?: boolean;
	className?: string;
	"aria-label"?: string;
};

// A native range input, restyled: 4px track, 22px thumb with a soft shadow.
export function Slider({
	value,
	onChange,
	min = 0,
	max = 100,
	step = 1,
	disabled,
	className,
	...aria
}: SliderProps) {
	const percent = max === min ? 0 : ((value - min) / (max - min)) * 100;
	return (
		<input
			type="range"
			aria-label={aria["aria-label"]}
			value={value}
			min={min}
			max={max}
			step={step}
			disabled={disabled}
			onChange={(event) => onChange?.(Number(event.target.value))}
			style={{
				background: `linear-gradient(to right, var(--primary) 0%, var(--primary) ${percent}%, transparent ${percent}%, transparent 100%)`,
			}}
			className={cn(
				"h-1 w-full cursor-pointer appearance-none rounded-full bg-black/10 outline-none disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white/15",
				"focus-visible:ring-[3px] focus-visible:ring-ring/30",
				"[&::-webkit-slider-thumb]:size-[22px] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_1px_4px_rgb(0_0_0/0.28)] [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:active:scale-95",
				"[&::-moz-range-thumb]:size-[22px] [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-white",
				className,
			)}
		/>
	);
}
