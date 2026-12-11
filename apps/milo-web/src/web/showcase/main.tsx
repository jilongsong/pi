import { createRoot } from "react-dom/client";
import { ShowcaseApp } from "./App.tsx";
import "../styles.css";

const stored = localStorage.getItem("pi-ui-theme");
const system = window.matchMedia("(prefers-color-scheme: dark)");
const apply = (): void => {
	const dark = stored === "dark" || (stored !== "light" && system.matches);
	document.documentElement.classList.toggle("dark", dark);
};
apply();

const root = document.getElementById("root");
if (!root) throw new Error("#root is missing");

createRoot(root).render(<ShowcaseApp />);
