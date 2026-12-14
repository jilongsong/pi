// Renders build/icon.png from the same geometry as the in-app bot mark: a white
// rounded square with the black bot on it, so the taskbar and installer show the
// app's own face. Pure Node (zlib + a tiny rasterizer), no image tooling.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SIZE = 512;
const SCALE = SIZE / 24;
const SAMPLES = 4;
const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "build");

/** Rounded-rectangle containment in viewBox units. */
function inRoundRect(x, y, left, top, width, height, radius) {
	const dx = Math.max(left + radius - x, 0, x - (left + width - radius));
	const dy = Math.max(top + radius - y, 0, y - (top + height - radius));
	return dx * dx + dy * dy <= radius * radius;
}

/** Everything drawn in ink, in viewBox units. */
function inInk(x, y) {
	const headX = x - 12;
	const headY = y - 13;
	const head = headX * headX + headY * headY <= 81;
	const radius = Math.hypot(headX, headY);
	const angle = ((Math.atan2(headY, headX) * 180) / Math.PI + 360) % 360;
	// The band arcs over the head: 195..345 degrees with y pointing down.
	const band = radius >= 9.65 && radius <= 11.55 && angle >= 195 && angle <= 345;
	const cups = inRoundRect(x, y, 0.8, 9.4, 3.4, 6.8, 1.7) || inRoundRect(x, y, 19.8, 9.4, 3.4, 6.8, 1.7);
	const eyes = inRoundRect(x, y, 8.2, 10.8, 2.6, 5.2, 1.3) || inRoundRect(x, y, 13.2, 10.8, 2.6, 5.2, 1.3);
	if (eyes) return false;
	return head || band || cups;
}

function inSquare(x, y) {
	return inRoundRect(x, y, 0, 0, 24, 24, 5.4);
}

const pixels = Buffer.alloc(SIZE * SIZE * 4);
for (let py = 0; py < SIZE; py += 1) {
	for (let px = 0; px < SIZE; px += 1) {
		let ink = 0;
		let field = 0;
		for (let sy = 0; sy < SAMPLES; sy += 1) {
			for (let sx = 0; sx < SAMPLES; sx += 1) {
				const x = (px + (sx + 0.5) / SAMPLES) / SCALE;
				const y = (py + (sy + 0.5) / SAMPLES) / SCALE;
				if (inSquare(x, y)) field += 1;
				// Inset the mark so it keeps clear of the rounded square's edges.
				const markX = 12 + (x - 12) / 0.72;
				const markY = 12 + (y - 12) / 0.72;
				if (inInk(markX, markY)) ink += 1;
			}
		}
		const total = SAMPLES * SAMPLES;
		const background = field / total;
		const inkShare = ink / total;
		// White paper under the ink; both composited over transparency.
		const alpha = background;
		const shade = background > 0 ? 1 - (inkShare / background) * (1 - 17 / 255) : 0;
		const value = Math.round(255 * shade);
		const offset = (py * SIZE + px) * 4;
		pixels[offset] = value;
		pixels[offset + 1] = value;
		pixels[offset + 2] = value;
		pixels[offset + 3] = Math.round(alpha * 255);
	}
}

function crc32(buffer) {
	let crc = 0xffffffff;
	for (const byte of buffer) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
	const length = Buffer.alloc(4);
	length.writeUInt32BE(data.length);
	const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([length, body, crc]);
}

const header = Buffer.alloc(13);
header.writeUInt32BE(SIZE, 0);
header.writeUInt32BE(SIZE, 4);
header[8] = 8;
header[9] = 6;

const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let row = 0; row < SIZE; row += 1) {
	raw[row * (SIZE * 4 + 1)] = 0;
	pixels.copy(raw, row * (SIZE * 4 + 1) + 1, row * SIZE * 4, (row + 1) * SIZE * 4);
}

mkdirSync(outDir, { recursive: true });
const png = Buffer.concat([
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
	chunk("IHDR", header),
	chunk("IDAT", deflateSync(raw, { level: 9 })),
	chunk("IEND", Buffer.alloc(0)),
]);
writeFileSync(join(outDir, "icon.png"), png);
console.log(`Icon written: ${join(outDir, "icon.png")} (${SIZE}x${SIZE})`);
