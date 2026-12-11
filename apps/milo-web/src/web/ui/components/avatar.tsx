import { cn } from "@/web/lib/utils";

export type AvatarProps = {
	name: string;
	src?: string;
	size?: "sm" | "md" | "lg" | "xl";
	/** Shows a status dot in the corner. */
	status?: "online" | "busy" | "offline";
	className?: string;
};

const SIZES = {
	sm: "size-6 text-[10px]",
	md: "size-8 text-[12px]",
	lg: "size-10 text-[14px]",
	xl: "size-14 text-[18px]",
} as const;

const STATUS = {
	online: "bg-[#34c759]",
	busy: "bg-[#ff3b30]",
	offline: "bg-[#8e8e93]",
} as const;

function initials(name: string): string {
	const parts = name.trim().split(/\s+/).slice(0, 2);
	return parts.map((part) => Array.from(part)[0] ?? "").join("").toUpperCase() || "?";
}

export function Avatar({ name, src, size = "md", status, className }: AvatarProps) {
	return (
		<span className={cn("relative inline-flex shrink-0", className)}>
			<span
				className={cn(
					"grid place-items-center overflow-hidden rounded-full bg-secondary font-semibold text-secondary-foreground ring-1 ring-inset ring-black/5 dark:ring-white/10",
					SIZES[size],
				)}
			>
				{src ? <img src={src} alt={name} className="size-full object-cover" /> : initials(name)}
			</span>
			{status ? (
				<span
					className={cn(
						"absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-background",
						STATUS[status],
					)}
				/>
			) : null}
		</span>
	);
}
