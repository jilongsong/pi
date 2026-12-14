// The Milo bot: a round head with mask-cut eyes. Worn with headphones it is the
// brand mark; bare it is the character that speaks in the conversation. Moods
// only change classed parts, so new expressions are CSS work, not new geometry.
import { useId } from "react";

type BotVariant = "headphones" | "plain";
type BotMood = "idle" | "thinking";

type BotProps = {
	variant: BotVariant;
	mood?: BotMood;
	className?: string;
};

/** The Milo character: a round bot head, with headphones or bare, idle or thinking. */
export function Bot({ variant, mood = "idle", className }: BotProps) {
	const maskId = `milo-bot-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
	// The bare head sits slightly higher in the box, since no band needs the room.
	const headY = variant === "headphones" ? 13 : 12.6;
	return (
		<svg
			viewBox="0 0 24 24"
			className={`milo-bot milo-bot--${variant} milo-bot--${mood} ${className ?? ""}`}
			aria-hidden="true"
			focusable="false"
		>
			<mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
				<rect width="24" height="24" fill="black" />
				<circle cx="12" cy={headY} r="9" fill="white" />
				<rect className="milo-bot__eye" x="8.2" y={headY - 2.2} width="2.6" height="5.2" rx="1.3" fill="black" />
				<rect className="milo-bot__eye" x="13.2" y={headY - 2.2} width="2.6" height="5.2" rx="1.3" fill="black" />
			</mask>
			<g className="milo-bot__body" fill="currentColor">
				{variant === "headphones" ? (
					<>
						{/*
						 * The band arcs above the head so it reads as a band, not an
						 * outline, and its ends slide behind the cups. Draw order matters:
						 * band, then cups, then the face on top.
						 */}
						<path
							className="milo-bot__band"
							d="M1.76 10.26a10.6 10.6 0 0 1 20.48 0"
							fill="none"
							stroke="currentColor"
							strokeWidth="1.9"
							strokeLinecap="round"
						/>
						<rect className="milo-bot__cup" x="0.8" y="9.4" width="3.4" height="6.8" rx="1.7" />
						<rect className="milo-bot__cup" x="19.8" y="9.4" width="3.4" height="6.8" rx="1.7" />
					</>
				) : (
					<>
						{/* Small ears keep the bare head readable as a bot down to 18px. */}
						<rect className="milo-bot__ear" x="0.9" y="10.7" width="2.8" height="4.8" rx="1.4" />
						<rect className="milo-bot__ear" x="20.3" y="10.7" width="2.8" height="4.8" rx="1.4" />
					</>
				)}
				<rect width="24" height="24" mask={`url(#${maskId})`} />
			</g>
		</svg>
	);
}
