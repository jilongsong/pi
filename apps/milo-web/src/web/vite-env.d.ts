/// <reference types="vite/client" />

// Exposed by the desktop shell's preload; absent in a plain browser, where every
// desktop-only styling hook below stays inert.
interface Window {
	miloDesktop?: {
		platform: string;
		versions: { electron: string; chrome: string; node: string };
		/** The shell draws no window frame; these move the window for the page. */
		window: {
			minimize(): void;
			toggleMaximize(): void;
			close(): void;
			/** Subscribe to maximize/restore; returns the unsubscribe function. */
			onMaximizeChange(callback: (maximized: boolean) => void): () => void;
		};
	};
}
