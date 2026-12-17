// What an empty conversation offers. The server derives these from the project
// directory, so the three rows are the project's own next steps rather than the
// same generic prompts in every workspace.
import { z } from "zod";

/** Icons the page knows how to draw; a new kind needs a case there, not a glyph. */
export const SUGGESTION_ICONS = ["folder", "git", "terminal", "book", "test", "package", "search"] as const;
export type SuggestionIcon = (typeof SUGGESTION_ICONS)[number];

export const suggestionSchema = z.object({
	id: z.string(),
	icon: z.enum(SUGGESTION_ICONS),
	label: z.string(),
	/** Written into the composer; the person can edit it before sending. */
	prompt: z.string(),
});
export type Suggestion = z.infer<typeof suggestionSchema>;

export const suggestionsResponseSchema = z.object({
	/** The directory the suggestions describe. */
	dir: z.string(),
	/** Short facts the page shows as chips: stack, language, git. */
	badges: z.array(z.string()).max(4),
	suggestions: z.array(suggestionSchema).max(4),
});
export type SuggestionsResponse = z.infer<typeof suggestionsResponseSchema>;
