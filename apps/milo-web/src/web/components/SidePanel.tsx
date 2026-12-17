// The island's right column: a document, or an explanation of what lands here.
// It is a sibling of the conversation column, so the toolbar above the thread
// does not run over it, and its left edge drags to resize (double-click resets).
//
// The empty state is part of the design, not a placeholder: a pane that opens as
// blank white tells a person nothing, and the toolbar icon alone is too small to
// teach what the pane is for.
import { FileText, Globe, Images, PanelRight, X } from "lucide-react";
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

/**
 * What the pane is for, in the pane itself. The three lines name what can land
 * here; nothing pretends an empty pane is a feature.
 */
function PanelEmpty({ onClose }: { onClose: () => void }) {
	return (
		<div className="flex h-full min-h-0 flex-col bg-surface">
			<div className="flex h-[46px] shrink-0 items-center gap-2 border-b border-border/70 px-3">
				<PanelRight className="size-3.5 shrink-0 text-muted-foreground" />
				<span className="text-[12px] font-semibold leading-4">功能区</span>
				<span className="flex-1" />
				<button
					type="button"
					aria-label="收起功能区"
					title="收起功能区"
					onClick={onClose}
					className="grid size-6 place-items-center rounded-[7px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
				>
					<X className="size-3.5" />
				</button>
			</div>
			<div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto px-5 pb-10">
				<div className="mx-auto w-full max-w-[300px]">
					<div className="mb-3 grid size-9 place-items-center rounded-[10px] bg-secondary/70 text-muted-foreground">
						<FileText className="size-4" />
					</div>
					<h2 className="text-[13px] font-semibold leading-5 tracking-[-0.01em]">这里放你正在读的东西</h2>
					<p className="mt-1 text-[12px] leading-[19px] text-muted-foreground">
						对话里出现的文件卡片、Milo 登记的文档和图片，点开后都在这一栏打开，不会打断消息流。
					</p>
					<ul className="mt-4 flex flex-col gap-1.5 text-[11.5px] leading-[18px] text-muted-foreground/85">
						<li className="flex items-start gap-2">
							<FileText className="mt-[2px] size-3.5 shrink-0 text-muted-foreground/70" />
							<span>Markdown、表格、代码、JSON、PDF 和网页都有对应的渲染。</span>
						</li>
						<li className="flex items-start gap-2">
							<Images className="mt-[2px] size-3.5 shrink-0 text-muted-foreground/70" />
							<span>图片点开后在这里放大，仍可下载或单独打开。</span>
						</li>
						<li className="flex items-start gap-2">
							<Globe className="mt-[2px] size-3.5 shrink-0 text-muted-foreground/70" />
							<span>桌面端打开的浏览器会占据这一栏，收起后回到原处。</span>
						</li>
					</ul>
					<p className="mt-4 text-[11px] leading-[18px] text-muted-foreground/60">
						左缘可拖动调整宽度，双击复位。
					</p>
				</div>
			</div>
		</div>
	);
}

/** The widest the panel can get while the conversation keeps its floor. */
function maxWidth(viewport: number, railOpen: boolean): number {
	return Math.max(MIN_WIDTH, viewport - (railOpen ? RAIL_WIDTH : 0) - MIN_CHAT_WIDTH);
}

function clampWidth(width: number, viewport: number, railOpen: boolean): number {
	return Math.min(Math.max(width, MIN_WIDTH), maxWidth(viewport, railOpen));
}

export function SidePanel({ open, railOpen, onClose }: { open: boolean; railOpen: boolean; onClose: () => void }) {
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
			<div style={{ width: panelWidth }} className="flex h-full flex-col border-l border-border/70">
				{preview ? <ArtifactPreview artifact={preview} /> : <PanelEmpty onClose={onClose} />}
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
