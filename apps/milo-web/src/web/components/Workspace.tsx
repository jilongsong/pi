// The page skeleton. Three surfaces share one canvas: the left navigation, the
// white content island (rounded top-left against the tint, no border), and the
// workbench panel docked on the island's right edge.
import { useState } from "react";
import { useStore } from "../store.ts";
import { Composer } from "./Composer.tsx";
import { EmptyState } from "./EmptyState.tsx";
import { SessionBar } from "./SessionBar.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { Thread } from "./Thread.tsx";
import { TrustBanner } from "./TrustBanner.tsx";
import { WorkbenchPanel } from "./WorkbenchPanel.tsx";

export function Workspace() {
	const messages = useStore((state) => state.messages);
	const [railOpen, setRailOpen] = useState(true);
	const [panelOpen, setPanelOpen] = useState(true);

	return (
		<div className="app-canvas relative flex h-full overflow-hidden">
			<Sidebar open={railOpen} />

			<main className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-tl-[26px] bg-surface">
				<SessionBar
					railOpen={railOpen}
					onToggleRail={() => setRailOpen((value) => !value)}
					panelOpen={panelOpen}
					onTogglePanel={() => setPanelOpen((value) => !value)}
				/>
				<TrustBanner />

				<div className="flex min-h-0 flex-1">
					<section className="flex min-w-0 flex-1 flex-col">
						{messages.length === 0 ? (
							<div className="flex min-h-0 flex-1 flex-col justify-center">
								<EmptyState />
							</div>
						) : (
							<Thread />
						)}
						<Composer />
					</section>

					<WorkbenchPanel open={panelOpen} />
				</div>
			</main>
		</div>
	);
}
