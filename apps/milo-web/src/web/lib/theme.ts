// Theme preference shared by the settings dialog and the boot sequence. The
// stored value is the source of truth; "system" follows the OS live.
export type Theme = "system" | "light" | "dark";

const THEME_KEY = "pi-ui-theme";
const scheme = window.matchMedia("(prefers-color-scheme: dark)");

export function readTheme(): Theme {
	const stored = localStorage.getItem(THEME_KEY);
	return stored === "light" || stored === "dark" ? stored : "system";
}

function paint(theme: Theme): void {
	document.documentElement.classList.toggle(
		"dark",
		theme === "dark" || (theme === "system" && scheme.matches),
	);
}

export function applyTheme(theme: Theme): void {
	localStorage.setItem(THEME_KEY, theme);
	paint(theme);
}

export function initTheme(): void {
	paint(readTheme());
	scheme.addEventListener("change", () => {
		if (readTheme() === "system") paint("system");
	});
}
