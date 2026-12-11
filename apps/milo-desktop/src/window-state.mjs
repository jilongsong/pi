// Window bounds: restore the last size, but never onto a display that is gone.
export const MIN_SIZE = { width: 900, height: 600 };

// A window whose title bar is off-screen cannot be dragged back, so require
// this much of it to stay on a known work area.
const MIN_VISIBLE = 64;

/**
 * @param {{ x?: number, y?: number, width?: number, height?: number } | undefined | null} bounds
 * @param {{ x: number, y: number, width: number, height: number }[]} workAreas
 * @returns {{ x?: number, y?: number, width: number, height: number } | null}
 */
export function clampBounds(bounds, workAreas) {
	if (!bounds || typeof bounds !== "object") return null;
	if (!isPositive(bounds.width) || !isPositive(bounds.height)) return null;

	const area = pickArea(bounds.x, bounds.y, workAreas);
	if (!area) return null;

	const size = {
		width: Math.min(Math.max(Math.round(bounds.width), MIN_SIZE.width), area.width),
		height: Math.min(Math.max(Math.round(bounds.height), MIN_SIZE.height), area.height),
	};
	if (typeof bounds.x !== "number" || typeof bounds.y !== "number") return size;
	if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) return size;

	const x = Math.round(bounds.x);
	const y = Math.round(bounds.y);
	const visible =
		x >= area.x - MIN_VISIBLE &&
		x <= area.x + area.width - MIN_VISIBLE &&
		y >= area.y - MIN_VISIBLE &&
		y <= area.y + area.height - MIN_VISIBLE;
	return visible ? { ...size, x, y } : size;
}

function isPositive(value) {
	return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function pickArea(x, y, workAreas) {
	if (!Array.isArray(workAreas) || workAreas.length === 0) return null;
	if (typeof x === "number" && typeof y === "number") {
		const hit = workAreas.find(
			(area) =>
				x >= area.x - MIN_VISIBLE &&
				x <= area.x + area.width - MIN_VISIBLE &&
				y >= area.y - MIN_VISIBLE &&
				y <= area.y + area.height - MIN_VISIBLE,
		);
		if (hit) return hit;
	}
	return workAreas[0];
}
