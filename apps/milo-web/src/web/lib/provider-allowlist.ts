// The page only surfaces the providers the deployment actually uses. The kernel
// still knows every builtin catalog (~40 providers, ~1500 models); this list is
// the single place that decides which of them reach the UI.
export const PROVIDER_ALLOWLIST: readonly string[] = ["deepseek", "anthropic", "custom"];

export function isAllowedProvider(providerId: string): boolean {
	return PROVIDER_ALLOWLIST.includes(providerId);
}