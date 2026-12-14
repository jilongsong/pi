// A scrolling wheel in the style of the iOS picker: rows snap to a fixed band,
// the edges fade out, and the centred row is the value. Scrolling is native, so
// trackpad, mouse wheel, and touch keep their own momentum and feel.
import { useCallback, useEffect, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { cn } from "../lib/utils.ts";

const ROW_HEIGHT = 36;
const VISIBLE_ROWS = 5;
const HEIGHT = ROW_HEIGHT * VISIBLE_ROWS;
const PADDING = (HEIGHT - ROW_HEIGHT) / 2;
/** Ignore the scroll events our own smooth scroll produces. */
const PROGRAMMATIC_MS = 260;

type TimeWheelProps = {
	label: string;
	values: readonly number[];
	value: number;
	format?: (value: number) => string;
	onChange: (value: number) => void;
	disabled?: boolean;
	className?: string;
};

export function TimeWheel({
	label,
	values,
	value,
	format,
	onChange,
	disabled = false,
	className,
}: TimeWheelProps) {
	const boxRef = useRef<HTMLDivElement | null>(null);
	const frame = useRef(0);
	const firstScroll = useRef(true);
	const programmaticUntil = useRef(0);
	const index = Math.max(0, values.indexOf(value));

	// A value that changed from outside scrolls the wheel into place.
	useEffect(() => {
		const element = boxRef.current;
		if (!element) return;
		const top = index * ROW_HEIGHT;
		if (Math.abs(element.scrollTop - top) <= 1) {
			firstScroll.current = false;
			return;
		}
		if (firstScroll.current) {
			// No animation on the first paint: the wheel starts on its value.
			element.scrollTop = top;
			firstScroll.current = false;
			return;
		}
		programmaticUntil.current = Date.now() + PROGRAMMATIC_MS;
		element.scrollTo({ top, behavior: "smooth" });
	}, [index]);

	const readNearest = useCallback((): number | undefined => {
		const element = boxRef.current;
		if (!element) return undefined;
		const nearest = Math.round(element.scrollTop / ROW_HEIGHT);
		return values[Math.min(Math.max(nearest, 0), values.length - 1)];
	}, [values]);

	const onScroll = useCallback(() => {
		if (Date.now() < programmaticUntil.current) return;
		if (frame.current) return;
		frame.current = requestAnimationFrame(() => {
			frame.current = 0;
			const next = readNearest();
			if (next !== undefined && next !== value) onChange(next);
		});
	}, [onChange, readNearest, value]);

	/** One step from the keyboard, clamped to the ends. */
	const step = (delta: number): void => {
		const next = values[Math.min(Math.max(index + delta, 0), values.length - 1)];
		if (next !== undefined) onChange(next);
	};

	const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
		switch (event.key) {
			case "ArrowUp":
				step(-1);
				break;
			case "ArrowDown":
				step(1);
				break;
			case "PageUp":
				step(-VISIBLE_ROWS);
				break;
			case "PageDown":
				step(VISIBLE_ROWS);
				break;
			case "Home":
				step(-values.length);
				break;
			case "End":
				step(values.length);
				break;
			default:
				return;
		}
		event.preventDefault();
	};

	return (
		<div className={cn("flex min-w-0 flex-1 flex-col items-center gap-1", className)}>
			<div className="relative w-full" style={{ height: HEIGHT }}>
				{/* The selection band sits behind the rows, so the text is never tinted. */}
				<div className="pointer-events-none absolute inset-x-1 top-1/2 h-9 -translate-y-1/2 rounded-[9px] bg-foreground/[0.055] dark:bg-white/[0.07]" />
				<div
					ref={boxRef}
					role="listbox"
					aria-label={label}
					tabIndex={disabled ? -1 : 0}
					onScroll={onScroll}
					onKeyDown={onKeyDown}
					className={cn(
						"wheel-scroll relative h-full w-full overflow-y-scroll overscroll-contain outline-none",
						disabled && "pointer-events-none opacity-50",
					)}
					style={{
						scrollSnapType: "y mandatory",
						maskImage: "linear-gradient(to bottom, transparent 0%, #000 20%, #000 80%, transparent 100%)",
						WebkitMaskImage:
							"linear-gradient(to bottom, transparent 0%, #000 20%, #000 80%, transparent 100%)",
					}}
				>
					<div style={{ height: PADDING }} />
					{values.map((item) => (
						<button
							key={item}
							type="button"
							tabIndex={-1}
							onClick={() => onChange(item)}
							style={{ height: ROW_HEIGHT, scrollSnapAlign: "center" }}
							className={cn(
								"flex w-full items-center justify-center text-[15px] leading-none tabular-nums transition-colors duration-150",
								item === value ? "font-medium text-foreground" : "text-muted-foreground/45",
							)}
						>
							{format ? format(item) : item}
						</button>
					))}
					<div style={{ height: PADDING }} />
				</div>
			</div>
			<span className="text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground/55">{label}</span>
		</div>
	);
}
