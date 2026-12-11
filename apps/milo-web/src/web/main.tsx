import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { initTheme } from "./lib/theme.ts";
import "./styles.css";

initTheme();

const root = document.getElementById("root");
if (!root) throw new Error("#root is missing");

createRoot(root).render(<App />);
