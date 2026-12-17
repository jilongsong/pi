// The written project cards: what each project is for, where it stands, and
// when it is due. Facts the host derives (a running session, a task contract)
// describe the moment; a card is the sentence the person wrote, so it is stored
// rather than inferred and it wins when both exist.
//
// One JSON file, keyed by the same normalized path the registry uses. A card
// whose project was removed is kept: re-adding the directory brings the card
// back, the same way sessions survive removal.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import type { WorkbenchCard } from "../contract/workbench.ts";
import { pathKey } from "./projects.ts";

const fileSchema = z.object({
	version: z.literal(1),
	/** `pathKey(path)` → the card; `path` keeps the spelling the person added. */
	cards: z.record(
		z.string(),
		z.object({
			path: z.string(),
			goal: z.string(),
			stage: z.string(),
			nextStep: z.string(),
			dueAt: z.number().nullable(),
			updatedAt: z.number(),
		}),
	),
});
type CardFile = z.infer<typeof fileSchema>;

type StoredCard = CardFile["cards"][string];

function freshFile(): CardFile {
	return { version: 1, cards: {} };
}

export class WorkbenchStore {
	readonly #file: string;
	#data: CardFile | null = null;

	constructor(file = join(getAgentDir(), "milo-web", "workbench", "cards.json")) {
		this.#file = file;
	}

	/** Cards by path key, for the board to merge. */
	cards(): Map<string, WorkbenchCard> {
		const loaded = this.#load();
		const cards = new Map<string, WorkbenchCard>();
		for (const [key, entry] of Object.entries(loaded.cards)) {
			cards.set(key, {
				goal: entry.goal,
				stage: entry.stage,
				nextStep: entry.nextStep,
				dueAt: entry.dueAt,
				updatedAt: entry.updatedAt,
			});
		}
		return cards;
	}

	/** Write one card and return the whole map, so the caller can answer with it. */
	save(path: string, card: Omit<WorkbenchCard, "updatedAt">, now = Date.now()): Map<string, WorkbenchCard> {
		const data = this.#load();
		const key = pathKey(path);
		const entry: StoredCard = { path, ...card, updatedAt: now };
		data.cards[key] = entry;
		this.#persist(data);
		return this.cards();
	}

	/** Forget one project's card; the project itself stays in the registry. */
	remove(path: string): Map<string, WorkbenchCard> {
		const data = this.#load();
		delete data.cards[pathKey(path)];
		this.#persist(data);
		return this.cards();
	}

	#load(): CardFile {
		if (this.#data) return this.#data;
		try {
			const parsed = fileSchema.safeParse(JSON.parse(readFileSync(this.#file, "utf8")));
			this.#data = parsed.success ? parsed.data : freshFile();
		} catch {
			// A missing, truncated or hand-edited file must not break the page.
			this.#data = freshFile();
		}
		return this.#data;
	}

	#persist(data: CardFile): void {
		this.#data = data;
		mkdirSync(dirname(this.#file), { recursive: true });
		const temporary = `${this.#file}.tmp`;
		writeFileSync(temporary, JSON.stringify(data, null, 2), "utf8");
		renameSync(temporary, this.#file);
	}
}
