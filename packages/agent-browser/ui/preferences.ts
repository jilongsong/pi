/**
 * Boolean preferences stored in `localStorage` and broadcast to every listener in the
 * same window (toolbar switch, assistant context bar, settings panel).
 *
 * A factory instead of a fixed module so a host can keep its own keys, and so two
 * browser panels in one app do not overwrite each other's switches.
 */

export interface BooleanPreference {
	read(): boolean;
	write(value: boolean): void;
	subscribe(listener: (value: boolean) => void): () => void;
}

export interface BooleanPreferenceOptions {
	storageKey: string;
	eventName: string;
	defaultValue: boolean;
}

export function createBooleanPreference(options: BooleanPreferenceOptions): BooleanPreference {
	const { storageKey, eventName, defaultValue } = options;

	function read(): boolean {
		if (typeof window === "undefined") return defaultValue;
		try {
			const raw = window.localStorage.getItem(storageKey);
			if (raw === null) return defaultValue;
			return raw === "true";
		} catch {
			return defaultValue;
		}
	}

	/**
	 * Writes and broadcasts. A failed write (private mode, quota) is ignored: the current
	 * session must still see one consistent value across all three entry points.
	 */
	function write(value: boolean): void {
		try {
			window.localStorage.setItem(storageKey, value ? "true" : "false");
		} catch {
			/* storage unavailable: the in-memory listeners below still fire */
		}
		try {
			window.dispatchEvent(new CustomEvent<boolean>(eventName, { detail: value }));
		} catch {
			/* event dispatch failure must not break the caller */
		}
	}

	function subscribe(listener: (value: boolean) => void): () => void {
		if (typeof window === "undefined") return () => {};

		const onCustom = (event: Event) => {
			const detail = (event as CustomEvent<boolean>).detail;
			listener(typeof detail === "boolean" ? detail : read());
		};
		// Another window changed the same key.
		const onStorage = (event: StorageEvent) => {
			if (event.key !== storageKey) return;
			listener(read());
		};

		window.addEventListener(eventName, onCustom);
		window.addEventListener("storage", onStorage);
		return () => {
			window.removeEventListener(eventName, onCustom);
			window.removeEventListener("storage", onStorage);
		};
	}

	return { read, write, subscribe };
}
