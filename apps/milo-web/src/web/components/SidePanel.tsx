// The island's right column: a full-height, empty utility pane for now. It is a
// sibling of the conversation column, so the toolbar above the thread does not
// run over it, and its left edge drags to resize (double-click resets).
import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";
import { ArtifactPreview } from "./ArtifactPreview.tsx";

const MIN_WIDTH = 280;
// Opens as wide as the conversation column beside it, so the island reads as two
// comparable panes rather than a chat with a sliver on the side.
const DEFAULT_WIDTH = 560;
const MIN_CHAT_WIDTH = 820;
const RAIL_WIDTH = 268;

/** The widest the panel can get while the conversation keeps its floor. */
function maxWidth(viewport: number, railOpen: boolean): number {
	return Math.max(MIN_WIDTH, viewport - (railOpen ? RAIL_WIDTH : 0) - MIN_CHAT_WIDTH);
}

function clampWidth(width: number, viewport: number, railOpen: boolean): number {
	return Math.min(Math.max(width, MIN_WIDTH), maxWidth(viewport, railOpen));
}

export function SidePanel({ open, railOpen }: { open: boolean; railOpen: boolean }) {
	const [viewport, setViewport] = useState(() => window.innerWidth);
	const [width, setWidth] = useState(() => clampWidth(DEFAULT_WIDTH, window.innerWidth, railOpen));
	const [dragging, setDragging] = useState(false);
	const drag = useRef<{ startX: number; startWidth: number } | null>(null);
	// The document lives in the store, so the panel can stay mounted while closed.
	const preview = useStore((state) => (state.previewId ? state.artifacts[state.previewId] : undefined));

	useEffect(() => {
		const onResize = () => setViewport(window.innerWidth);
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);

	const panelWidth = clampWidth(width, viewport, railOpen);

	useEffect(() => {
		if (!dragging) return;
		const onMove = (event: PointerEvent) => {
			const start = drag.current;
			if (!start) return;
			setWidth(clampWidth(start.startWidth + start.startX - event.clientX, window.innerWidth, railOpen));
		};
		const stop = () => {
			drag.current = null;
			setDragging(false);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", stop);
		window.addEventListener("pointercancel", stop);
		document.body.style.userSelect = "none";
		document.body.style.cursor = "col-resize";
		return () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", stop);
			window.removeEventListener("pointercancel", stop);
			document.body.style.userSelect = "";
			document.body.style.cursor = "";
		};
	}, [dragging, railOpen]);

	const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
		event.preventDefault();
		drag.current = { startX: event.clientX, startWidth: panelWidth };
		setDragging(true);
	};

	const resetWidth = () => setWidth(clampWidth(DEFAULT_WIDTH, viewport, railOpen));

	const onHandleKeyDown = useCallback(
		(event: ReactKeyboardEvent<HTMLDivElement>) => {
			if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
			event.preventDefault();
			setWidth(clampWidth(panelWidth + (event.key === "ArrowLeft" ? 24 : -24), window.innerWidth, railOpen));
		},
		[panelWidth, railOpen],
	);

	return (
		<aside
			style={{ width: open ? panelWidth : 0 }}
			className={cn("relative h-full shrink-0 overflow-hidden", dragging ? "" : "transition-[width] duration-300 ease-spring")}
		>
			<div style={{ width: panelWidth }} className="h-full border-l border-border/70">
				{preview ? <ArtifactPreview artifact={preview} /> : null}
			</div>
			{open ? (
				<div
					role="separator"
					aria-orientation="vertical"
					aria-label="调整功能区宽度"
					aria-valuenow={panelWidth}
					aria-valuemin={MIN_WIDTH}
					aria-valuemax={maxWidth(viewport, railOpen)}
					tabIndex={0}
					title="拖动调整宽度 · 双击复位"
					onPointerDown={startDrag}
					onDoubleClick={resetWidth}
					onKeyDown={onHandleKeyDown}
					className="group absolute left-0 top-0 flex h-full w-2 cursor-col-resize touch-none items-center justify-center outline-none"
				>
					<span
						className={cn(
							"h-8 w-[3px] rounded-full transition-colors duration-200",
							dragging ? "bg-primary/60" : "bg-transparent group-hover:bg-foreground/20 group-focus-visible:bg-primary/50",
						)}
					/>
				</div>
			) : null}
		</aside>
	);
}
