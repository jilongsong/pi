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
import { WorkbenchView } from "./WorkbenchView.tsx";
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
	const artifactNonce = useStore((state) => state.artifactNonce);

	// Opening a document is also a request to see it: the pane comes out with it.
	// The nonce covers the second click on the same card after the pane was closed.
	useEffect(() => {
		if (previewId) setPanelOpen(true);
	}, [previewId, artifactNonce]);

	// The browser owns the right edge while it is open; the empty utility pane
	// must not reappear behind it when the browser is toggled from its own button.
	useEffect(() => {
		if (browserOpen) setPanelOpen(false);
	}, [browserOpen]);

	// One right-hand surface at a time, and one control for it. With a browser
	// shell this opens/collapses the browser; otherwise it toggles the utility
	// pane that is the conversation column's sibling.
	const utilityLabel = browserOpen
		? "收起浏览器"
		: browserApi
			? "打开浏览器"
			: previewId
				? "展开功能区（有一份文档）"
				: "展开功能区";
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
		// Collapsing keeps the document: the card that opened it is still in the
		// transcript, and the toolbar shows a dot while a document waits in there.
		setPanelOpen((value) => !value);
	};

	return (
		<div className="app-canvas relative flex h-full overflow-hidden">
			<Sidebar
				open={railOpen}
				view={view}
				onOpenSettings={() => setSettingsOpen(true)}
				onOpenWorkbench={() => setView("workbench")}
				onOpenAutomations={() => setView("automations")}
				onOpenLibrary={() => setView("library")}
			/>

			<main className="relative flex min-w-0 flex-1 overflow-hidden rounded-tl-[12px] bg-surface">
				<div className="flex min-w-0 flex-1 flex-col">
					<SessionBar
						railOpen={railOpen}
						onToggleRail={() => setRailOpen((value) => !value)}
						onOpenSettings={() => setSettingsOpen(true)}
						{...(view === "workbench" ? { title: "工作台", onBack: () => setView("thread") } : {})}
						{...(view === "automations" ? { title: "自动化", onBack: () => setView("thread") } : {})}
						{...(view === "library" ? { title: "能力库", onBack: () => setView("thread") } : {})}
					/>
					<TrustBanner />

					{view === "library" ? (
						<LibraryView />
					) : view === "workbench" ? (
						<WorkbenchView />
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

				{browserOpen ? null : (
					<SidePanel open={panelOpen} railOpen={railOpen} onClose={() => setPanelOpen(false)} />
				)}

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
					{/*
					 * While the pane is open its own header owns the close button, and this
					 * corner overlaps that header; two X marks ten pixels apart is worse
					 * than one. The browser keeps its toggle: it has no header of ours.
					 */}
					{panelOpen && !browserOpen ? null : (
						<button
							type="button"
							aria-label={utilityLabel}
							title={utilityLabel}
							aria-pressed={browserOpen || panelOpen}
							onClick={toggleUtility}
							className="relative grid size-8 shrink-0 place-items-center rounded-[8px] text-muted-foreground transition-colors duration-150 hover:bg-secondary hover:text-foreground"
						>
							{browserOpen ? <PanelRightClose className="size-4" /> : <PanelRight className="size-4" />}
							{/* A document waiting behind a collapsed pane: the dot is the only sign. */}
							{previewId && !panelOpen && !browserOpen ? (
								<span
									className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-primary"
									aria-hidden="true"
								/>
							) : null}
						</button>
					)}
					<WindowControls />
				</div>
			</main>

			<SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
		</div>
	);
}
