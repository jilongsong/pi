// Glass needs a backdrop it can bend. Every demo sits on a soft, contained
// light field so refraction and blur are visible without a full-page wallpaper.
import type { ReactNode } from "react";
import { cn } from "@/web/lib/utils";

export function DemoSurface({ children, className }: { children: ReactNode; className?: string }) {
	return (
		<div className={cn("relative overflow-hidden rounded-2xl border border-border/70 p-6", className)}>
			<div
				aria-hidden
				className="pointer-events-none absolute inset-0 -z-10"
				style={{
					background:
						"radial-gradient(120% 90% at 12% 8%, rgb(122 184 255 / 0.32), transparent 60%), radial-gradient(90% 80% at 88% 18%, rgb(255 158 196 / 0.26), transparent 62%), radial-gradient(120% 100% at 50% 108%, rgb(158 240 216 / 0.24), transparent 66%), var(--background)",
				}}
			/>
			{children}
		</div>
	);
}
