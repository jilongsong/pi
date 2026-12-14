// Which providers reach the UI. The kernel still knows every builtin catalog
// (~40 providers, ~1500 models); builtins reach the page only through this list.
// Providers defined in models.json always pass, so any number of custom
// providers is manageable, not just one hardcoded id.
export const PROVIDER_ALLOWLIST: readonly string[] = ["deepseek", "anthropic"];

/** True when the page may surface a provider: allowlisted builtin or defined in models.json. */
export function isAllowedProvider(providerId: string, custom = false): boolean {
	return custom || PROVIDER_ALLOWLIST.includes(providerId);
}

/** The set of provider ids the page may surface, given what the host reported. */
export function allowedProviderIds(
	providers: ReadonlyArray<{ id: string; custom?: boolean }>,
): Set<string> {
	return new Set(providers.filter((entry) => isAllowedProvider(entry.id, entry.custom ?? false)).map((entry) => entry.id));
}