/**
 * Sign in to one MCP server without a session.
 *
 * The session's `/mcp` manager owns its own sign-in because it owns the live
 * connection and its challenge. A host that only has a config entry (a settings
 * page) needs the same flow without the connection: the credential store, the
 * resolved `oauth` settings, and pi's client identity. Keeping that derivation
 * here means the store keys stay in one place and a host never rebuilds them.
 */

import type { McpServerConfig } from "./config.ts";
import { resolveConfigValueOrThrow } from "../../core/resolve-config-value.ts";
import {
	McpOAuthCredentialStore,
	signInMcpServer,
	type McpSignInPrompt,
} from "./oauth.ts";

export type { McpSignInPrompt } from "./oauth.ts";

export interface SignInMcpServerOptions {
	name: string;
	/** The server's config, as an `mcpServers` entry. Must be an HTTP server; OAuth is the only remote auth. */
	config: McpServerConfig;
	prompt: McpSignInPrompt;
	signal?: AbortSignal;
	/** Defaults to the credentials in the agent directory, the file sessions read. */
	credentials?: McpOAuthCredentialStore;
}

/** Whether a config entry authenticates with OAuth: HTTP, and no `Authorization` header or `auth.provider`. */
export function usesMcpOAuth(config: McpServerConfig): boolean {
	if (!("url" in config) || config.auth) return false;
	return !Object.keys(config.headers ?? {}).some((header) => header.toLowerCase() === "authorization");
}

/**
 * Run the browser sign-in for one server and store the credentials the next
 * session will use. Throws when the sign-in fails or is cancelled, with the
 * message the user should see.
 */
export async function signInMcpServerStandalone(options: SignInMcpServerOptions): Promise<void> {
	const { config, name } = options;
	if (!usesMcpOAuth(config)) throw new Error(`MCP server "${name}" does not use OAuth.`);
	const serverUrl = "url" in config ? config.url : undefined;
	if (serverUrl === undefined) throw new Error(`MCP server "${name}" does not use OAuth.`);
	const credentials = options.credentials ?? new McpOAuthCredentialStore();
	await signInMcpServer({
		serverUrl,
		store: credentials.forServer(name, serverUrl),
		settings: oauthSettings(config, name),
		prompt: options.prompt,
		...(options.signal ? { signal: options.signal } : {}),
	});
}

/**
 * The `oauth` block of a config entry, with `${VAR}` references resolved the way
 * a session resolves them. Mirrors `McpServerConnection.oauthSettings()`.
 */
function oauthSettings(config: McpServerConfig, name: string) {
	const oauth = "url" in config ? config.oauth : undefined;
	if (!oauth) return {};
	return {
		clientId: oauth.clientId,
		clientSecret:
			oauth.clientSecret === undefined
				? undefined
				: resolveConfigValueOrThrow(oauth.clientSecret, `MCP server "${name}" oauth.clientSecret`),
		callbackPort: oauth.callbackPort,
		callbackUrl: oauth.callbackUrl,
		scope: oauth.scope,
		clientName: oauth.clientName,
		clientRegistration: oauth.clientRegistration,
		authServerMetadataUrl: oauth.authServerMetadataUrl ? new URL(oauth.authServerMetadataUrl) : undefined,
	};
}
