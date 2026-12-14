import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/spline-sans-mono";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { initTheme } from "./lib/theme.ts";
import "./styles.css";

initTheme();

// The desktop shell hides the native frame; this attribute turns on the drag
// regions and the room for the window controls. In a browser it stays unset.
const desktop = window.miloDesktop;
if (desktop) document.documentElement.dataset.desktop = desktop.platform;

const root = document.getElementById("root");
if (!root) throw new Error("#root is missing");

createRoot(root).render(<App />);
