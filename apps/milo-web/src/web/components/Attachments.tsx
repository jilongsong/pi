// The attachment row shared by the composer and the message editor: thumbnails
// with a remove button, and the paperclip that adds more.
import { Paperclip, X } from "lucide-react";
import { useRef } from "react";
import { MAX_PROMPT_IMAGES } from "../../contract/api.ts";
import { type Attachment, readImageFiles, SUPPORTED_IMAGE_TYPES } from "../lib/attachments.ts";
import { useStore } from "../store.ts";

/** Thumbnails of the images a message will carry, each removable. */
export function AttachmentChips({
	attachments,
	onRemove,
}: {
	attachments: readonly Attachment[];
	onRemove: (key: number) => void;
}) {
	if (attachments.length === 0) return null;
	return (
		<>
			{attachments.map((attachment) => (
				<div key={attachment.key} className="group/attachment relative">
					<img
						src={attachment.preview}
						alt={attachment.name}
						title={attachment.name}
						className="size-14 rounded-[10px] object-cover ring-1 ring-border"
					/>
					<button
						type="button"
						aria-label={`移除 ${attachment.name}`}
						title="移除"
						onClick={() => onRemove(attachment.key)}
						className="absolute -right-1.5 -top-1.5 grid size-4 place-items-center rounded-full bg-foreground text-background opacity-70 transition-opacity hover:opacity-100 focus-visible:opacity-100"
					>
						<X className="size-2.5" />
					</button>
				</div>
			))}
		</>
	);
}

/**
 * The paperclip: reads picked files and hands over what could be used. Problems
 * (wrong type, too large, over the limit) surface as page notices.
 */
export function AttachmentButton({
	attachments,
	onAdded,
	disabled = false,
}: {
	attachments: readonly Attachment[];
	onAdded: (attachments: Attachment[]) => void;
	disabled?: boolean;
}) {
	const input = useRef<HTMLInputElement>(null);
	const pushNotice = useStore((state) => state.pushNotice);
	const full = attachments.length >= MAX_PROMPT_IMAGES;

	const pick = async (files: readonly File[]): Promise<void> => {
		const result = await readImageFiles(files, MAX_PROMPT_IMAGES - attachments.length);
		for (const problem of result.problems) pushNotice({ level: "warning", message: problem });
		if (result.attachments.length > 0) onAdded(result.attachments);
	};

	return (
		<>
			<input
				ref={input}
				type="file"
				accept={SUPPORTED_IMAGE_TYPES.join(",")}
				multiple
				hidden
				onChange={(event) => {
					const files = [...(event.target.files ?? [])];
					// Reset first: picking the same file twice must fire onChange again.
					event.target.value = "";
					void pick(files);
				}}
			/>
			<button
				type="button"
				aria-label="添加图片"
				title={
					disabled
						? "当前模型标记为不支持图片输入：系统设置 → 模型 → 编辑该模型 → 勾上「支持图片输入」"
						: full
							? "图片数量已到上限"
							: "添加图片（也可以粘贴或拖入）"
				}
				disabled={disabled || full}
				onClick={() => input.current?.click()}
				className="grid size-7 shrink-0 place-items-center rounded-[8px] text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
			>
				<Paperclip className="size-3.5" />
			</button>
		</>
	);
}
