import { cn } from "@/web/lib/utils";

export type ProgressProps = {
	value: number;
	max?: number;
	className?: string;
	"aria-label"?: string;
};

export function Progress({ value, max = 100, className, ...aria }: ProgressProps) {
	const percent = Math.max(0, Math.min(100, (value / max) * 100));
	return (
		<div
			role="progressbar"
			aria-valuenow={value}
			aria-valuemin={0}
			aria-valuemax={max}
			aria-label={aria["aria-label"]}
			className={cn("h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/15", className)}
		>
			<div
				className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
				style={{ width: `${percent}%` }}
			/>
		</div>
	);
}
