import { cva, type VariantProps } from "class-variance-authority";
import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/web/lib/utils";

const alert = cva("flex gap-3 rounded-xl border p-3.5", {
	variants: {
		variant: {
			info: "border-primary/25 bg-primary/[0.08] text-foreground",
			success: "border-[#34c759]/30 bg-[#34c759]/[0.1] text-foreground",
			warning: "border-[#ff9500]/35 bg-[#ff9500]/[0.1] text-foreground",
			danger: "border-destructive/30 bg-destructive/[0.08] text-foreground",
		},
	},
	defaultVariants: { variant: "info" },
});

const ICONS = {
	info: { Icon: Info, className: "text-primary" },
	success: { Icon: CheckCircle2, className: "text-[#1d7a34] dark:text-[#4cd964]" },
	warning: { Icon: AlertTriangle, className: "text-[#b26a00] dark:text-[#ffb340]" },
	danger: { Icon: XCircle, className: "text-destructive" },
} as const;

export type AlertProps = ComponentProps<"div"> &
	VariantProps<typeof alert> & {
		title: string;
		description?: ReactNode;
		/** Hide the status icon. */
		hideIcon?: boolean;
	};

export function Alert({ className, variant = "info", title, description, hideIcon, children, ...props }: AlertProps) {
	const { Icon, className: iconClass } = ICONS[variant ?? "info"];
	return (
		<div role="alert" className={cn(alert({ variant }), className)} {...props}>
			{hideIcon ? null : <Icon className={cn("mt-0.5 size-4 shrink-0", iconClass)} />}
			<div className="min-w-0">
				<div className="text-[13px] font-semibold">{title}</div>
				{description ? (
					<div className="mt-0.5 text-[12px] leading-5 text-muted-foreground">{description}</div>
				) : null}
				{children}
			</div>
		</div>
	);
}
