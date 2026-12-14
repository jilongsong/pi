// Skills as the library lists them: what the open session loaded, where each one
// came from, and the diagnostics the loader produced.
//
// Read-only. A skill is a file (`SKILL.md` or a single `.md`) that the kernel
// discovers at session start and on reload; the page never edits it.
import { z } from "zod";

/** Where a skill came from, in the order the list groups them. */
export const SKILL_SCOPES = ["user", "project", "package", "path"] as const;
export type SkillScope = (typeof SKILL_SCOPES)[number];

export const skillSchema = z.object({
	name: z.string(),
	description: z.string(),
	/** The `SKILL.md`, or the `.md` for a single-file skill. */
	filePath: z.string(),
	scope: z.enum(SKILL_SCOPES),
	/**
	 * False when the skill sets `disable-model-invocation`: the model never sees it
	 * in the system prompt, and only `/skill:<name>` loads it.
	 */
	modelVisible: z.boolean(),
});
export type SkillInfo = z.infer<typeof skillSchema>;

export const skillDiagnosticSchema = z.object({
	level: z.enum(["warning", "error", "collision"]),
	message: z.string(),
	path: z.string().optional(),
});
export type SkillDiagnostic = z.infer<typeof skillDiagnosticSchema>;

export const skillsResponseSchema = z.object({
	skills: z.array(skillSchema),
	diagnostics: z.array(skillDiagnosticSchema),
	/**
	 * The session the list was read from. Null when no session is open, since skills
	 * are discovered per session (trust, cwd and settings all take part).
	 */
	sessionId: z.string().nullable(),
});
export type SkillsResponse = z.infer<typeof skillsResponseSchema>;
