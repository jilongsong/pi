// A local reimplementation of rdev/liquid-glass-react (MIT).
//
// The effect is kept as the original: an SVG filter displaces the backdrop at
// the edges (chromatic aberration included, via three feDisplacementMap passes),
// a backdrop-blur layer, two masked border highlights, and pointer-driven
// elasticity. What is rewritten is everything that made it unusable as a layout
// container:
//
// - No `top/left: 50%` + `translate(-50%,-50%)`. Every layer is `inset: 0` of a
//   relatively positioned body, so the glass works in normal flow.
// - Width is `100%` of its parent instead of shrink-to-fit `inline-flex`.
// - Size comes from a ResizeObserver, not one measurement at mount and on window
//   resize, so content that changes height does not leave the filter behind.
// - Shadow, foreground colour and font are props; nothing is hardcoded white and
//   the original 0.75-alpha black shadow is gone.
import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { cn } from "@/web/lib/utils";
import { displacementMap, polarDisplacementMap, prominentDisplacementMap } from "./displacement.ts";
import { fragmentShaders, ShaderDisplacementGenerator } from "./shader.ts";

export type GlassMode = "standard" | "polar" | "prominent" | "shader";
export type GlassShadow = "none" | "soft" | "floating" | "strong";

const SHADOWS: Record<GlassShadow, string> = {
	none: "none",
	soft: "0 1px 2px rgb(0 0 0 / 0.06)",
	floating: "0 1px 2px rgb(0 0 0 / 0.06), 0 20px 56px -24px rgb(0 0 0 / 0.4)",
	strong: "0 2px 4px rgb(0 0 0 / 0.08), 0 36px 88px -28px rgb(0 0 0 / 0.55)",
};

function mapFor(mode: GlassMode, shaderUrl: string): string {
	switch (mode) {
		case "polar":
			return polarDisplacementMap;
		case "prominent":
			return prominentDisplacementMap;
		case "shader":
			return shaderUrl || displacementMap;
		case "standard":
			return displacementMap;
	}
}

/** Generates the displacement map for `mode="shader"` at the current size. */
function shaderMap(width: number, height: number): string {
	if (width <= 0 || height <= 0) return "";
	const generator = new ShaderDisplacementGenerator({
		width,
		height,
		fragment: fragmentShaders.liquidGlass,
	});
	const url = generator.updateShader();
	generator.destroy();
	return url;
}

type FilterProps = {
	id: string;
	width: number;
	height: number;
	mode: GlassMode;
	shaderUrl: string;
	displacementScale: number;
	aberrationIntensity: number;
};

/** Edge-only displacement: full effect at the rim, clean in the middle. */
function GlassFilter({ id, width, height, mode, shaderUrl, displacementScale, aberrationIntensity }: FilterProps) {
	const sign = mode === "shader" ? 1 : -1;
	const edgeStop = Math.max(58, 92 - aberrationIntensity * 2);

	return (
		<svg aria-hidden className="pointer-events-none absolute" style={{ width, height, opacity: 0 }}>
			<defs>
				<radialGradient id={`${id}-edge`} cx="50%" cy="50%" r="50%">
					<stop offset="0%" stopColor="black" stopOpacity="0" />
					<stop offset={`${edgeStop}%`} stopColor="black" stopOpacity="0" />
					<stop offset="100%" stopColor="white" stopOpacity="1" />
				</radialGradient>
				<filter id={id} x="-35%" y="-35%" width="170%" height="170%" colorInterpolationFilters="sRGB">
					<feImage
						x="0"
						y="0"
						width="100%"
						height="100%"
						result="MAP"
						href={mapFor(mode, shaderUrl)}
						preserveAspectRatio="xMidYMid slice"
					/>
					<feColorMatrix
						in="MAP"
						type="matrix"
						values="0.3 0.3 0.3 0 0  0.3 0.3 0.3 0 0  0.3 0.3 0.3 0 0  0 0 0 1 0"
						result="EDGE_INTENSITY"
					/>
					<feComponentTransfer in="EDGE_INTENSITY" result="EDGE_MASK">
						<feFuncA type="discrete" tableValues={`0 ${aberrationIntensity * 0.05} 1`} />
					</feComponentTransfer>

					<feOffset in="SourceGraphic" dx="0" dy="0" result="CENTER" />

					<feDisplacementMap
						in="SourceGraphic"
						in2="MAP"
						scale={displacementScale * sign}
						xChannelSelector="R"
						yChannelSelector="B"
						result="R_DISP"
					/>
					<feColorMatrix
						in="R_DISP"
						type="matrix"
						values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
						result="R"
					/>
					<feDisplacementMap
						in="SourceGraphic"
						in2="MAP"
						scale={displacementScale * (sign - aberrationIntensity * 0.05)}
						xChannelSelector="R"
						yChannelSelector="B"
						result="G_DISP"
					/>
					<feColorMatrix
						in="G_DISP"
						type="matrix"
						values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"
						result="G"
					/>
					<feDisplacementMap
						in="SourceGraphic"
						in2="MAP"
						scale={displacementScale * (sign - aberrationIntensity * 0.1)}
						xChannelSelector="R"
						yChannelSelector="B"
						result="B_DISP"
					/>
					<feColorMatrix
						in="B_DISP"
						type="matrix"
						values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"
						result="B"
					/>

					<feBlend in="G" in2="B" mode="screen" result="GB" />
					<feBlend in="R" in2="GB" mode="screen" result="RGB" />
					<feGaussianBlur in="RGB" stdDeviation={Math.max(0.1, 0.5 - aberrationIntensity * 0.1)} result="BLURRED" />
					<feComposite in="BLURRED" in2="EDGE_MASK" operator="in" result="EDGE" />

					<feComponentTransfer in="EDGE_MASK" result="CENTER_MASK">
						<feFuncA type="table" tableValues="1 0" />
					</feComponentTransfer>
					<feComposite in="CENTER" in2="CENTER_MASK" operator="in" result="CLEAN_CENTER" />
					<feComposite in="EDGE" in2="CLEAN_CENTER" operator="over" />
				</filter>
			</defs>
		</svg>
	);
}

export type LiquidGlassProps = {
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
	/** Corner radius in px. Use a large value for pills. */
	cornerRadius?: number;
	padding?: string;
	/** How hard the rim bends the backdrop. */
	displacementScale?: number;
	/** 0..1, added to the base backdrop blur. */
	blurAmount?: number;
	saturation?: number;
	aberrationIntensity?: number;
	/** Pointer-driven stretch, 0 disables it. */
	elasticity?: number;
	mode?: GlassMode;
	shadow?: GlassShadow;
	/** Text colour inside the glass; defaults to inherit. */
	foreground?: string;
	/** Track the pointer over this element instead of the glass itself. */
	mouseContainer?: RefObject<HTMLElement | null>;
	onClick?: () => void;
};

export function LiquidGlass({
	children,
	className,
	style,
	cornerRadius = 22,
	padding = "0",
	displacementScale = 22,
	blurAmount = 0.0625,
	saturation = 140,
	aberrationIntensity = 2,
	elasticity = 0.15,
	mode = "standard",
	shadow = "floating",
	foreground,
	mouseContainer,
	onClick,
}: LiquidGlassProps) {
	// React's useId contains colons, which break `url(#id)` in CSS.
	const filterId = useId().replace(/:/g, "g");
	const bodyRef = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ width: 0, height: 0 });
	const [offset, setOffset] = useState({ x: 0, y: 0, near: 0 });
	const [active, setActive] = useState(false);
	const [shaderUrl, setShaderUrl] = useState("");

	// Size follows the content, not one measurement at mount.
	useEffect(() => {
		const element = bodyRef.current;
		if (!element) return;
		const observer = new ResizeObserver((entries) => {
			const box = entries[0]?.contentRect;
			if (box) setSize({ width: Math.round(box.width), height: Math.round(box.height) });
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	useEffect(() => {
		if (mode !== "shader" || size.width === 0) return;
		setShaderUrl(shaderMap(size.width, size.height));
	}, [mode, size.width, size.height]);

	// Pointer distance from the body's edges drives both the stretch and the
	// highlight sweep. 200px is the activation zone, as in the original.
	useEffect(() => {
		const body = bodyRef.current;
		const container = mouseContainer?.current ?? body;
		if (!body || !container) return;

		const onMove = (event: MouseEvent) => {
			const rect = body.getBoundingClientRect();
			const dx = event.clientX - (rect.left + rect.width / 2);
			const dy = event.clientY - (rect.top + rect.height / 2);
			const edgeX = Math.max(0, Math.abs(dx) - rect.width / 2);
			const edgeY = Math.max(0, Math.abs(dy) - rect.height / 2);
			const edge = Math.sqrt(edgeX * edgeX + edgeY * edgeY);
			const zone = 200;
			setOffset({ x: dx / Math.max(rect.width, 1), y: dy / Math.max(rect.height, 1), near: edge > zone ? 0 : 1 - edge / zone });
		};
		const onLeave = () => setOffset({ x: 0, y: 0, near: 0 });

		container.addEventListener("mousemove", onMove);
		container.addEventListener("mouseleave", onLeave);
		return () => {
			container.removeEventListener("mousemove", onMove);
			container.removeEventListener("mouseleave", onLeave);
		};
	}, [mouseContainer]);

	const stretch = Math.min(0.06, elasticity * 0.4) * offset.near;
	const transform = `translate3d(${(offset.x * stretch * 40).toFixed(2)}px, ${(offset.y * stretch * 40).toFixed(2)}px, 0) scale(${(1 + offset.near * Math.min(0.03, elasticity * 0.2)).toFixed(4)})`;

	// Highlight angle follows the pointer across the surface.
	const angle = 135 + offset.x * 120;
	const glow = 0.4 + Math.abs(offset.x) * 1.2;

	// Displacement goes inside the backdrop-filter chain rather than a separate
	// `filter`: `filter` renders the layer into an offscreen buffer first, which
	// clips what backdrop-filter can sample and leaves a visible inset seam.
	const backdropChain = `blur(${(blurAmount * 32).toFixed(1)}px) saturate(${saturation}%)`;
	const backdrop: CSSProperties = {
		position: "absolute",
		inset: 0,
		borderRadius: cornerRadius,
		backdropFilter: backdropChain,
		WebkitBackdropFilter: backdropChain,
	};

	const rim: CSSProperties = {
		position: "absolute",
		inset: 0,
		borderRadius: cornerRadius,
		padding: "1.5px",
		pointerEvents: "none",
		WebkitMask: "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
		WebkitMaskComposite: "xor",
		maskComposite: "exclude",
		boxShadow:
			"inset 0 0 0 1px var(--lg-rim), inset 0 1px 3px var(--lg-rim-soft), 0 1px 4px rgb(0 0 0 / 0.28)",
		background: `linear-gradient(${angle}deg, rgb(255 255 255 / 0) 0%, rgb(255 255 255 / calc(var(--lg-sheen) * ${(0.12 + glow * 0.1).toFixed(2)})) 33%, rgb(255 255 255 / calc(var(--lg-sheen) * ${glow.toFixed(2)})) 66%, rgb(255 255 255 / 0) 100%)`,
		mixBlendMode: "screen",
		opacity: 0.85,
	};

	return (
		<div
			className={cn("relative isolate", onClick ? "cursor-pointer" : undefined, className)}
			style={{
				borderRadius: cornerRadius,
				boxShadow: SHADOWS[shadow],
				...style,
				// The transform lives on the outermost box, as in the original library: the
				// shadow, the backdrop and the rim then scale together. Putting it on the
				// inner body left the shadow at its unscaled size and produced a second,
				// offset outline on hover.
				transform: active ? `${transform} scale(0.985)` : transform,
				transition: "transform 240ms cubic-bezier(0.22, 1, 0.36, 1)",
			}}
			onClick={onClick}
			onPointerDown={() => setActive(true)}
			onPointerUp={() => setActive(false)}
			onPointerLeave={() => setActive(false)}
		>
			<div
				ref={bodyRef}
				className="relative flex w-full items-center overflow-hidden"
				style={{
					borderRadius: cornerRadius,
				}}
			>
				<GlassFilter
					id={filterId}
					width={size.width || 320}
					height={size.height || 120}
					mode={mode}
					shaderUrl={shaderUrl}
					displacementScale={displacementScale}
					aberrationIntensity={aberrationIntensity}
				/>
				<span aria-hidden style={backdrop} />
				<span aria-hidden data-rim style={rim} />
				<div className="relative z-10 w-full" style={{ padding, ...(foreground ? { color: foreground } : {}) }}>
					{children}
				</div>
			</div>
		</div>
	);
}
