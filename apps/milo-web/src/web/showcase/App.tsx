import { useState } from "react";
import { cn } from "@/web/lib/utils";
import { ToastProvider, ToastViewport } from "@/web/ui/components/toast.tsx";
import { TooltipProvider } from "@/web/ui/components/tooltip.tsx";
import { demos, groups } from "./registry.tsx";

type Theme = "light" | "dark" | "system";

function ThemeSwitch({ value, onChange }: { value: Theme; onChange: (next: Theme) => void }) {
	const options: { value: Theme; label: string }[] = [
		{ value: "light", label: "浅色" },
		{ value: "dark", label: "深色" },
		{ value: "system", label: "跟随" },
	];
	return (
		<div className="inline-flex rounded-[10px] bg-black/[0.06] p-[2px] dark:bg-white/10">
			{options.map((option) => (
				<button
					key={option.value}
					type="button"
					onClick={() => onChange(option.value)}
					className={cn(
						"rounded-lg px-3 py-1 text-[12px] font-medium transition-all",
						value === option.value
							? "bg-white text-foreground shadow-sm dark:bg-white/15"
							: "text-muted-foreground hover:text-foreground",
					)}
				>
					{option.label}
				</button>
			))}
		</div>
	);
}

export function ShowcaseApp() {
	const [theme, setTheme] = useState<Theme>(() => {
		const stored = localStorage.getItem("pi-ui-theme");
		return stored === "light" || stored === "dark" ? stored : "system";
	});

	const applyTheme = (next: Theme): void => {
		setTheme(next);
		localStorage.setItem("pi-ui-theme", next);
		const dark = next === "dark" || (next === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
		document.documentElement.classList.toggle("dark", dark);
	};

	return (
		<TooltipProvider>
			<ToastProvider swipeDirection="right">
				<div className="min-h-full text-foreground">
					<div className="mx-auto flex max-w-[1180px] gap-12 px-8 py-10">
						<aside className="sticky top-10 hidden h-[calc(100vh-5rem)] w-52 shrink-0 lg:block">
							<div className="text-[13px] font-semibold tracking-tight">Apple UI Kit</div>
							<nav className="mt-6 space-y-6 overflow-y-auto pb-6 text-[13px]">
								{groups.map((group) => (
									<div key={group.name}>
										<div className="mb-2 px-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
											{group.name}
										</div>
										{group.items.map((demo) => (
											<a
												key={demo.id}
												href={`#${demo.id}`}
												className="block rounded-lg px-2 py-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
											>
												{demo.title}
											</a>
										))}
									</div>
								))}
							</nav>
						</aside>

						<main className="min-w-0 flex-1 pb-24">
							<header className="mb-10 flex flex-wrap items-end justify-between gap-4">
								<div>
									<h1 className="text-[28px] font-semibold tracking-tight">Apple UI Kit</h1>
									<p className="mt-1 text-[13px] text-muted-foreground">
										shadcn 基础件 + 液态玻璃材质 · 浅色与深色两套 token
									</p>
								</div>
								<ThemeSwitch value={theme} onChange={applyTheme} />
							</header>

							{demos.map((demo) => (
								<section key={demo.id} id={demo.id} className="mb-16 scroll-mt-10">
									<h2 className="text-[17px] font-semibold tracking-tight">{demo.title}</h2>
									{demo.description ? (
										<p className="mt-1 text-[13px] leading-6 text-muted-foreground">
											{demo.description}
										</p>
									) : null}
									<div className="mt-5">{demo.render()}</div>
								</section>
							))}
						</main>
					</div>
				</div>
				<ToastViewport />
			</ToastProvider>
		</TooltipProvider>
	);
}
