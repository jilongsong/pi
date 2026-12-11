import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The web app is a plain SPA. In development Vite proxies /api to the Node
// server; in a later desktop build the same server object is called in-process.
export default defineConfig({
	plugins: [react(), tailwindcss()],
	// The workspace root has react 19.3.0 and this app 19.3.1; without this the
	// page loads two copies and hooks fail with a null dispatcher.
	resolve: {
		dedupe: ["react", "react-dom"],
		alias: {
			"@": fileURLToPath(new URL("./src", import.meta.url)),
		},
	},
	server: {
		port: 5173,
		proxy: {
			// Keep the page's Host header: the API rejects requests whose Origin does
			// not match the Host it was addressed as.
			"/api": { target: "http://127.0.0.1:8787", changeOrigin: false },
		},
	},
});
