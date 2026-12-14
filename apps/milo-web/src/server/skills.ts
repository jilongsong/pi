// The skills the open session loaded, for the library's 技能 tab.
//
// Read from the session's own resource loader rather than by scanning directories
// again: trust, settings, packages and project overlays all decide what a session
// gets, and a second scanner would drift from it. The cost is that a page with no
// open session has nothing to report, which the response says with a null id.
import type { ResourceDiagnostic, Skill } from "@earendil-works/pi-coding-agent";
import {
	SKILL_SCOPES,
	type SkillDiagnostic,
	type SkillInfo,
	type SkillScope,
	type SkillsResponse,
} from "../contract/skills.ts";
import type { SessionHost } from "./session-host.ts";

export type SkillsDeps = {
	host: SessionHost;
};

export class Skills {
	readonly #deps: SkillsDeps;

	constructor(deps: SkillsDeps) {
		this.#deps = deps;
	}

	/** The skills of the open session, grouped by where they came from and sorted by name. */
	async describe(): Promise<SkillsResponse> {
		const sessionId = this.#deps.host.currentId;
		if (!sessionId) return { skills: [], diagnostics: [], sessionId: null };
		let loaded: Awaited<ReturnType<SessionHost["skills"]>>;
		try {
			loaded = await this.#deps.host.skills(sessionId);
		} catch {
			return { skills: [], diagnostics: [], sessionId: null };
		}
		const skills = loaded.skills.map(toSkill).sort((left, right) => {
			const byScope = SKILL_SCOPES.indexOf(left.scope) - SKILL_SCOPES.indexOf(right.scope);
			return byScope === 0 ? left.name.localeCompare(right.name) : byScope;
		});
		return { skills, diagnostics: loaded.diagnostics.map(toDiagnostic), sessionId };
	}
}

function toSkill(skill: Skill): SkillInfo {
	return {
		name: skill.name,
		description: skill.description,
		filePath: skill.filePath,
		scope: scopeOf(skill.sourceInfo),
		modelVisible: !skill.disableModelInvocation,
	};
}

/** A package's skill is named by the package; its download directory would only confuse. */
function scopeOf(sourceInfo: Skill["sourceInfo"]): SkillScope {
	if (sourceInfo.origin === "package") return "package";
	if (sourceInfo.scope === "user") return "user";
	if (sourceInfo.scope === "project") return "project";
	return "path";
}

function toDiagnostic(diagnostic: ResourceDiagnostic): SkillDiagnostic {
	return {
		level: diagnostic.type,
		message: diagnostic.message,
		...(diagnostic.path === undefined ? {} : { path: diagnostic.path }),
	};
}
