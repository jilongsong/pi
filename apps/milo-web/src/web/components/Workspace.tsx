// The page skeleton. Two outer columns: the session rail on the tinted canvas
// and the white content island. Inside the island, the conversation column owns
// the toolbar and composer, and the utility panel runs the full height beside
// it, split by one hairline.
import { BROWSER_HIDDEN_RECT, BrowserWindow, browserUiStore, getBrowserApi, useBrowserUi } from "agent-browser/ui";
import { PanelRight, PanelRightClose } from "lucide-react";
import { useEffect, useState } from "react";
import { useSessionActions } from "../lib/useSessionActions.ts";
import { useStore } from "../store.ts";
import { AutomationsView } from "./AutomationsView.tsx";
import { Composer } from "./Composer.tsx";
import { LibraryView } from "./LibraryView.tsx";
import { EmptyState } from "./EmptyState.tsx";
import { SessionBar } from "./SessionBar.tsx";
import { SettingsDialog } from "./SettingsDialog.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { SidePanel } from "./SidePanel.tsx";
import { TaskPill } from "./TaskPill.tsx";
import { Thread } from "./Thread.tsx";
import { TrustBanner } from "./TrustBanner.tsx";
import { WindowControls } from "./WindowControls.tsx";

export function Workspace() {
	const messages = useStore((state) => state.messages);
	const view = useStore((state) => state.view);
	const setView = useStore((state) => state.setView);
	const { open: openSession } = useSessionActions();
	const [railOpen, setRailOpen] = useState(true);
	const [panelOpen, setPanelOpen] = useState(false);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const browserOpen = useBrowserUi().open;
	const browserApi = getBrowserApi();
	const previewId = useStore((state) => state.previewId);
	const closeArtifact = useStore((state) => state.closeArtifact);

	// Opening a document is also a request to see it: the pane comes out with it.
	useEffect(() => {
		if (previewId) setPanelOpen(true);
	}, [previewId]);

	// The browser owns the right edge while it is open; the empty utility pane
	// must not reappear behind it when the browser is toggled from its own button.
	useEffect(() => {
		if (browserOpen) setPanelOpen(false);
	}, [browserOpen]);

	// One right-hand surface at a time. With a browser shell, the panel button
	// opens/collapses the browser (the toolbar toggle is hidden on narrow windows);
	// otherwise it toggles the utility pane that is still a sibling.
	const toggleUtility = (): void => {
		if (browserOpen) {
			browserUiStore.close();
			void browserApi?.setBounds(BROWSER_HIDDEN_RECT);
			return;
		}
		if (browserApi) {
			browserUiStore.open();
			// No URL: reveal the current page, or create the first tab.
			void browserApi.open();
			return;
		}
		// Collapsing the pane also drops the document, so reopening the same card works.
		if (panelOpen) closeArtifact();
		setPanelOpen((value) => !value);
	};

	return (
		<div className="app-canvas relative flex h-full overflow-hidden">
			<Sidebar
				open={railOpen}
				view={view}
				onOpenSettings={() => setSettingsOpen(true)}
				onOpenAutomations={() => setView("automations")}
				onOpenLibrary={() => setView("library")}
			/>

			<main className="relative flex min-w-0 flex-1 overflow-hidden rounded-tl-[12px] bg-surface">
				<div className="flex min-w-0 flex-1 flex-col">
					<SessionBar
						railOpen={railOpen}
						onToggleRail={() => setRailOpen((value) => !value)}
						onOpenSettings={() => setSettingsOpen(true)}
						{...(view === "automations" ? { title: "自动化", onBack: () => setView("thread") } : {})}
						{...(view === "library" ? { title: "能力库", onBack: () => setView("thread") } : {})}
					/>
					<TrustBanner />

					{view === "library" ? (
						<LibraryView />
					) : view === "automations" ? (
						<AutomationsView
							onOpenSession={(sessionId) => {
								setView("thread");
								void openSession(sessionId);
							}}
						/>
					) : (
						<div className="relative flex min-h-0 flex-1 flex-col">
							{/* Pinned to the conversation's corner, above the transcript it belongs to. */}
							<div className="pointer-events-none absolute right-4 top-2 z-20 flex justify-end">
								<div className="pointer-events-auto max-w-[min(100%,22rem)]">
									<TaskPill />
								</div>
							</div>
							{messages.length === 0 ? (
								<div className="flex min-h-0 flex-1 flex-col justify-center">
									<EmptyState />
								</div>
							) : (
								<Thread />
							)}
							<Composer />
						</div>
					)}
				</div>

				{browserOpen ? null : <SidePanel open={panelOpen} railOpen={railOpen} />}

				{/*
				 * Mounted even while closed: its effects subscribe to the main process
				 * and push the AI-read preference, which must work before the first
				 * browser_open. It returns null while the store is closed.
				 */}
				<BrowserWindow
					suppressed={settingsOpen}
					// The frameless shell draws its window controls over the island's
					// top-right corner; start the tab strip below them.
					topInset={window.miloDesktop ? 52 : 0}
					className="bg-surface"
				/>

				{/*
				 * Pinned to the island's corner, not to the chat column: toggling the
				 * panel changes that column's width, and inline controls would slide.
				 */}
				<div className="app-drag absolute right-0 top-0 z-30 flex h-[52px] items-center gap-1 pr-2">
					<button
						type="button"
						aria-label={
							browserOpen ? "收起浏览器" : browserApi ? "打开浏览器" : panelOpen ? "收起功能区" : "展开功能区"
						}
						title={browserOpen ? "收起浏览器" : browserApi ? "打开浏览器" : panelOpen ? "收起功能区" : "展开功能区"}
						aria-pressed={browserOpen || panelOpen}
						onClick={toggleUtility}
						className="grid size-8 shrink-0 place-items-center rounded-[8px] text-muted-foreground transition-colors duration-150 hover:bg-secondary hover:text-foreground"
					>
						{browserOpen || panelOpen ? (
							<PanelRightClose className="size-4" />
						) : (
							<PanelRight className="size-4" />
						)}
					</button>
					<WindowControls />
				</div>
			</main>

			<SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
		</div>
	);
}
