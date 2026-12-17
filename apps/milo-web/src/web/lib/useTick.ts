// A one-second clock for anything that counts down.
//
// Kept out of the components that use it so a ticking number re-renders its own
// row and not the page: the workbench shows an approval's remaining time in the
// focus card and in every inbox row.
import { useEffect, useState } from "react";

/** `intervalMs` null stops the clock (nothing is counting down). */
export function useTick(intervalMs: number | null): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (intervalMs === null) return;
		const id = window.setInterval(() => setNow(Date.now()), intervalMs);
		return () => window.clearInterval(id);
	}, [intervalMs]);
	return now;
}

/** `3:12`, never negative: an expired window reads as `0:00`, not `-0:04`. */
export function remainingText(deadlineAt: number, now: number): string {
	const seconds = Math.max(0, Math.ceil((deadlineAt - now) / 1000));
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
