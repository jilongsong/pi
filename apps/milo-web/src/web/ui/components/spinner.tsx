import { cn } from "@/web/lib/utils";

export type SpinnerProps = {
	size?: number;
	className?: string;
	"aria-label"?: string;
};

export function Spinner({ size = 16, className, ...aria }: SpinnerProps) {
	return (
		<span
			role="status"
			aria-label={aria["aria-label"] ?? "加载中"}
			className={cn(
				"inline-block animate-spin rounded-full border-2 border-current border-t-transparent opacity-70",
				className,
			)}
			style={{ width: size, height: size }}
		/>
	);
}
