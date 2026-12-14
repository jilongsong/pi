// The frameless shell's window controls, drawn by the page so they share its
// type, hover and radius instead of an OS overlay sitting on top. Rendered only
// inside the desktop shell; macOS keeps its traffic lights and gets nothing here.
import { useEffect, useState } from "react";

const BUTTON =
	"grid size-8 place-items-center rounded-[7px] text-muted-foreground transition-colors duration-150 hover:bg-secondary hover:text-foreground";

/** The icon box matches the stroke grid of the sketch above, not a icon font. */
function Glyph({ children }: { children: React.ReactNode }) {
	return (
		<svg
			viewBox="0 0 16 16"
			className="size-[15px]"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.2"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			{children}
		</svg>
	);
}

export function WindowControls() {
	const [maximized, setMaximized] = useState(false);
	const api = window.miloDesktop?.window;
	const platform = window.miloDesktop?.platform;

	useEffect(() => {
		if (!api) return;
		return api.onMaximizeChange(setMaximized);
	}, [api]);

	if (!api || platform === "darwin") return null;

	return (
		<div className="ml-0.5 flex items-center gap-0.5">
			<button type="button" aria-label="最小化" title="最小化" className={BUTTON} onClick={() => api.minimize()}>
				<Glyph>
					<path d="M3 8h10" />
				</Glyph>
			</button>
			<button
				type="button"
				aria-label={maximized ? "还原" : "最大化"}
				title={maximized ? "还原" : "最大化"}
				className={BUTTON}
				onClick={() => api.toggleMaximize()}
			>
				<Glyph>
					{maximized ? (
						<>
							<rect x="2.8" y="4.8" width="8.4" height="8.4" rx="0.8" />
							<path d="M5.4 2.9h7.7v7.7" />
						</>
					) : (
						<rect x="2.9" y="2.9" width="10.2" height="10.2" rx="0.8" />
					)}
				</Glyph>
			</button>
			<button
				type="button"
				aria-label="关闭窗口"
				title="关闭窗口"
				className="grid size-8 place-items-center rounded-[7px] text-muted-foreground transition-colors duration-150 hover:bg-[#e81123] hover:text-white"
				onClick={() => api.close()}
			>
				<Glyph>
					<path d="M3.6 3.6l8.8 8.8M12.4 3.6l-8.8 8.8" />
				</Glyph>
			</button>
		</div>
	);
}
