// The empty state's suggestions, derived from the directory itself: a Node repo
// with a typecheck script opens with a different move than a Python service or a
// folder that has never been a project.
//
// Only cheap synchronous probes live here (exists/stat and one package.json):
// this runs while the page is fading in, so it must not spawn a shell or wait on
// git. Every fact that reaches the page is proof of a real file, never a guess.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Suggestion, SuggestionsResponse } from "../contract/suggestions.ts";

type Manifest = {
	scripts: Record<string, string>;
	dependencies: string[];
};

/** A trust boundary: package.json is a file another program wrote. */
function readManifest(dir: string): Manifest | null {
	let text: string;
	try {
		text = readFileSync(join(dir, "package.json"), "utf8");
	} catch {
		return null;
	}
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return null;
	}
	if (!raw || typeof raw !== "object") return null;
	const record = raw as { scripts?: unknown; dependencies?: unknown; devDependencies?: unknown };
	const scripts: Record<string, string> = {};
	if (record.scripts && typeof record.scripts === "object") {
		for (const [key, value] of Object.entries(record.scripts)) {
			if (typeof value === "string") scripts[key] = value;
		}
	}
	const namesOf = (value: unknown): string[] => (value && typeof value === "object" ? Object.keys(value) : []);
	return { scripts, dependencies: [...namesOf(record.dependencies), ...namesOf(record.devDependencies)] };
}

function isDirectory(path: string): boolean {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
}

function exists(dir: string, name: string): boolean {
	return existsSync(join(dir, name));
}

/** The lockfile is the only honest source for which package manager runs here. */
const PACKAGE_MANAGERS = [
	{ lock: "pnpm-lock.yaml", name: "pnpm" },
	{ lock: "yarn.lock", name: "yarn" },
	{ lock: "bun.lockb", name: "bun" },
	{ lock: "bun.lock", name: "bun" },
	{ lock: "package-lock.json", name: "npm" },
] as const;

/** Framework names, ordered by how much they say about the project. */
const FRAMEWORKS = [
	{ dependency: "next", label: "Next.js" },
	{ dependency: "react", label: "React" },
	{ dependency: "vue", label: "Vue" },
	{ dependency: "svelte", label: "Svelte" },
	{ dependency: "astro", label: "Astro" },
	{ dependency: "vite", label: "Vite" },
	{ dependency: "electron", label: "Electron" },
	{ dependency: "hono", label: "Hono" },
	{ dependency: "express", label: "Express" },
	{ dependency: "tailwindcss", label: "Tailwind" },
] as const;

export function suggestFor(cwd: string): SuggestionsResponse {
	const manifest = readManifest(cwd);
	const badges: string[] = [];
	const addBadge = (label: string): void => {
		if (badges.length < 4 && !badges.includes(label)) badges.push(label);
	};

	for (const framework of FRAMEWORKS) {
		if (manifest?.dependencies.includes(framework.dependency)) addBadge(framework.label);
	}
	if (exists(cwd, "tsconfig.json")) addBadge("TypeScript");
	if (exists(cwd, "go.mod")) addBadge("Go");
	if (exists(cwd, "Cargo.toml")) addBadge("Rust");
	if (exists(cwd, "pyproject.toml") || exists(cwd, "requirements.txt")) addBadge("Python");
	if (exists(cwd, ".git")) addBadge("Git");

	const suggestions: Suggestion[] = [];
	const add = (suggestion: Suggestion): void => {
		if (suggestions.length < 4) suggestions.push(suggestion);
	};

	const packageManager = PACKAGE_MANAGERS.find((entry) => exists(cwd, entry.lock))?.name;
	const runnable = (script: string): boolean => Boolean(manifest?.scripts[script]);

	if (exists(cwd, "AGENTS.md")) {
		add({
			id: "agents",
			icon: "book",
			label: "按 AGENTS.md 的约定了解项目",
			prompt: "先读 AGENTS.md，再读 README 和目录结构，告诉我这个项目做什么、有哪些约定。",
		});
	}

	// One verification move at most before the reading ones: a failing check is
	// the most useful thing an agent can find on its first turn.
	const check = ["typecheck", "test", "lint"].find(runnable);
	if (check && packageManager) {
		add({
			id: `script-${check}`,
			icon: check === "test" ? "test" : "terminal",
			label: `跑一遍 ${packageManager} run ${check}`,
			prompt: `跑一遍 ${packageManager} run ${check}，失败的话帮我修。`,
		});
	}

	if (!exists(cwd, "AGENTS.md") && (exists(cwd, "README.md") || exists(cwd, "readme.md"))) {
		add({
			id: "readme",
			icon: "book",
			label: "读 README 总结这个项目",
			prompt: "读 README 和目录结构，告诉我这个项目是做什么的、怎么运行。",
		});
	}

	if (exists(cwd, ".git")) {
		add({
			id: "git",
			icon: "git",
			label: "看看最近的改动",
			prompt: "看看 git status 和最近几次提交，告诉我这个项目现在在做什么。",
		});
	}

	if (isDirectory(join(cwd, "docs"))) {
		add({
			id: "docs",
			icon: "search",
			label: "读 docs 里的文档",
			prompt: "读 docs 里的文档，整理出这个项目现在的能力和边界。",
		});
	}

	// Every directory has these, and a directory that is not a project has only
	// these: an empty state with one row reads unfinished, three does not.
	add({
		id: "structure",
		icon: "folder",
		label: "看看当前目录的结构",
		prompt: "看看当前目录的结构，先告诉我这是什么项目。",
	});
	add({
		id: "recent",
		icon: "search",
		label: "这个目录最近改过什么",
		prompt: "看看这个目录里最近改过的文件，告诉我它大概是什么、在做什么。",
	});

	return { dir: cwd, badges, suggestions };
}
