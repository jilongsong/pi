import * as TabsPrimitive from "@radix-ui/react-tabs";
import type { ComponentProps } from "react";
import { cn } from "@/web/lib/utils";

// Two looks share one set of primitives:
// - "segmented": the iOS control, selected tab raised on white
// - "underline": a settings-style bar with a bottom rule
type TabsVariant = "segmented" | "underline";

function Tabs(props: ComponentProps<typeof TabsPrimitive.Root>) {
	return <TabsPrimitive.Root {...props} />;
}

function TabsList({
	className,
	variant = "segmented",
	...props
}: ComponentProps<typeof TabsPrimitive.List> & { variant?: TabsVariant }) {
	return (
		<TabsPrimitive.List
			data-variant={variant}
			className={cn(
				"group",
				variant === "segmented"
					? "inline-flex rounded-[10px] bg-black/[0.06] p-[2px] dark:bg-white/[0.08]"
					: "flex items-center gap-6 border-b border-border",
				className,
			)}
			{...props}
		/>
	);
}

function TabsTrigger({ className, ...props }: ComponentProps<typeof TabsPrimitive.Trigger>) {
	return (
		<TabsPrimitive.Trigger
			className={cn(
				"text-muted-foreground outline-none transition-all duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/40 data-[state=active]:text-foreground",
				"group-data-[variant=segmented]:rounded-lg group-data-[variant=segmented]:px-3 group-data-[variant=segmented]:py-1 group-data-[variant=segmented]:text-[13px] group-data-[variant=segmented]:font-medium",
				"group-data-[variant=segmented]:data-[state=active]:bg-white group-data-[variant=segmented]:data-[state=active]:shadow-[0_1px_2px_rgb(0_0_0/0.08)] dark:group-data-[variant=segmented]:data-[state=active]:bg-white/[0.16]",
				"group-data-[variant=underline]:-mb-px group-data-[variant=underline]:border-b-2 group-data-[variant=underline]:border-transparent group-data-[variant=underline]:pb-2.5 group-data-[variant=underline]:text-[13px] group-data-[variant=underline]:font-medium",
				"group-data-[variant=underline]:data-[state=active]:border-primary",
				className,
			)}
			{...props}
		/>
	);
}

function TabsContent({ className, ...props }: ComponentProps<typeof TabsPrimitive.Content>) {
	return <TabsPrimitive.Content className={cn("mt-4 outline-none", className)} {...props} />;
}

export { Tabs, TabsContent, TabsList, TabsTrigger };
