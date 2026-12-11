import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Tailwind-aware class combiner; the host app's own `cn` is not imported so the package stays standalone. */
export function cn(...inputs: ClassValue[]): string {
	return twMerge(clsx(inputs));
}
