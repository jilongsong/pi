// The documents one turn produced, drawn under its message: images flat in the
// prose, everything else as a paper card that opens the right-hand panel.
import { useMemo } from "react";
import type { ArtifactKind, UiArtifact } from "../../contract/artifacts.ts";
import { ARTIFACT_BADGES, ARTIFACT_TINTS, artifactOrigin, artifactSubtitle, artifactUrl } from "../lib/artifacts.ts";
import { cn } from "../lib/utils.ts";
import { useStore } from "../store.ts";

/** The 40px square in front of the card: a real image, or a shape the kind is known by. */
function Thumbnail({ kind, url }: { kind: ArtifactKind; url: string }) {
	if (kind === "image") {
		return (
			<span className="grid size-10 flex-none place-items-center overflow-hidden rounded-[8px] ring-1 ring-border">
				<img src={url} alt="" className="size-full object-cover" />
			</span>
		);
	}
	if (kind === "markdown" || kind === "text") {
		return (
			<span className="grid size-10 flex-none place-items-center rounded-[8px] bg-secondary/60 ring-1 ring-border/60">
				<span className="w-6">
					<i className="mb-[3px] block h-[3px] rounded-full bg-foreground/25" />
					<i className="mb-[3px] block h-[2px] rounded-full bg-foreground/15" />
					<i className="mb-[3px] block h-[2px] rounded-full bg-foreground/15" />
					<i className="block h-[2px] w-2/3 rounded-full bg-foreground/15" />
				</span>
			</span>
		);
	}
	if (kind === "table") {
		return (
			<span className="grid size-10 flex-none place-items-center rounded-[8px] bg-secondary/60 ring-1 ring-border/60">
				<span className="grid w-6 grid-cols-4 grid-rows-3 gap-px">
					{Array.from({ length: 12 }, (_, cell) => (
						<i key={cell} className="h-[5px] border border-foreground/12" />
					))}
				</span>
			</span>
		);
	}
	if (kind === "pdf") {
		return (
			<span className="grid size-10 flex-none place-items-center rounded-[8px] bg-secondary/60 ring-1 ring-border/60">
				<span className="flex flex-col items-center gap-[3px]">
					<span className="flex flex-col gap-[2px] rounded-[2px] border border-border bg-surface px-[3px] py-[3px]">
						<i className="block h-[2px] w-3 bg-foreground/20" />
						<i className="block h-[2px] w-3 bg-foreground/12" />
						<i className="block h-[2px] w-2 bg-foreground/12" />
					</span>
					<span className="text-[8px] font-bold leading-none tracking-[0.04em] text-[rgb(192_57_43)]">PDF</span>
				</span>
			</span>
		);
	}
	return (
		<span
			className={cn(
				"grid size-10 flex-none place-items-center rounded-[8px] font-mono text-[10px] font-semibold text-white/90",
				ARTIFACT_TINTS[kind],
			)}
		>
			{ARTIFACT_BADGES[kind]}
		</span>
	);
}

/**
 * Cards for the documents a turn registered. Images stay inline (the user reads
 * a screenshot where it was produced); the rest open the panel on click.
 */
export function ArtifactCards({ toolCallIds }: { toolCallIds: readonly string[] }) {
	const artifacts = useStore((state) => state.artifacts);
	const previewId = useStore((state) => state.previewId);
	const openArtifact = useStore((state) => state.openArtifact);
	const sessionId = useStore((state) => state.sessionId);

	const mine = useMemo(() => {
		const found: UiArtifact[] = [];
		for (const id of toolCallIds) {
			const artifact = artifacts[id];
			if (artifact) found.push(artifact);
		}
		return found;
	}, [artifacts, toolCallIds]);

	if (mine.length === 0) return null;
	const images = mine.filter((artifact) => artifact.kind === "image");
	const files = mine.filter((artifact) => artifact.kind !== "image");

	return (
		<div className="mt-3 flex flex-col gap-2">
			{images.map((artifact) => (
				<button
					key={artifact.toolCallId}
					type="button"
					title={artifact.title}
					onClick={() => openArtifact(artifact.toolCallId)}
					className="block w-fit cursor-zoom-in rounded-[10px] focus-visible:ring-[3px] focus-visible:ring-ring/40"
				>
					<img
						src={artifactUrl(sessionId, artifact)}
						alt={artifact.title}
						className="max-h-[200px] max-w-[300px] rounded-[10px] bg-secondary/40 object-contain"
					/>
				</button>
			))}
			{files.length > 0 ? (
				<div className="flex flex-wrap gap-2">
					{files.map((artifact) => {
						const open = previewId === artifact.toolCallId;
						return (
							<button
								key={artifact.toolCallId}
								type="button"
								title={`${artifact.title} · ${artifactOrigin(artifact)}`}
								aria-pressed={open}
								onClick={() => openArtifact(artifact.toolCallId)}
								className={cn(
									"flex w-[212px] items-center gap-2.5 rounded-[12px] border bg-surface px-2.5 py-2 text-left shadow-[0_1px_2px_rgb(0_0_0/0.04),0_8px_24px_-18px_rgb(0_0_0/0.3)] transition-[transform,box-shadow,border-color] duration-150",
									"hover:-translate-y-px hover:shadow-[0_2px_4px_rgb(0_0_0/0.05),0_14px_30px_-20px_rgb(0_0_0/0.4)]",
									"focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none",
									open ? "border-primary/40 ring-[3px] ring-primary/10" : "border-border",
								)}
							>
								<Thumbnail kind={artifact.kind} url={artifactUrl(sessionId, artifact)} />
								<span className="min-w-0 flex-1">
									<span className="block truncate text-[12px] font-semibold leading-4 tracking-[-0.01em]">
										{artifact.title}
									</span>
									<span className="block truncate text-[10.5px] leading-[15px] text-muted-foreground">
										{artifactSubtitle(artifact)}
									</span>
								</span>
							</button>
						);
					})}
				</div>
			) : null}
		</div>
	);
}
