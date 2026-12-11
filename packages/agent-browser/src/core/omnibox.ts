/**
 * Omnibox parsing: turns what the user typed into a navigable URL.
 *
 * Rules (mirroring Chrome's address bar):
 *   - explicit scheme (including file://) -> open as-is;
 *   - local absolute path (E:/a.html, \\nas\share\a.html, /Users/...) -> file:/// URL;
 *   - IP / localhost / intranet host (.local etc.) / IPv6 literal, with or without port -> http://;
 *   - host with an explicit port (example.com:8080, dev-box:3000) -> http://;
 *   - looks like a host (contains a dot, no spaces) -> https://;
 *   - everything else -> search.
 *
 * Two rules exist because of observed failures:
 *   - `127.0.0.1` has a single-digit last label and `localhost:3003` has no dot, so both
 *     failed a naive host check and were sent to search. Intranet hosts almost always
 *     speak http, so prefixing https would only produce certificate errors.
 *   - `E:/dir/a.html` is neither `xxx://` (the drive letter has one slash) nor a host
 *     (the first label stops at the slash), so the whole path used to be URL-encoded
 *     into a search query.
 *
 * Full-width folding (`127。0。0。1`, `localhost：3003`) is only a rescue path: parse the
 * input as-is first, retry with folded characters, and accept only strict host shapes
 * after folding so a Chinese sentence ending in `。` is not treated as a host.
 */

export const DEFAULT_SEARCH_BASE = "https://www.bing.com/search?q=";

/**
 * Trusted roots for POSIX absolute paths. Windows drive letters and UNC paths have
 * explicit shapes, so they need no allowlist.
 */
const POSIX_PATH_PREFIX = /^\/(?:Users|home|tmp|var|opt|mnt|Volumes|private|usr|etc|srv|root)\//i;

/** Percent-encode each path segment; separators and the drive-letter colon stay as-is. */
function encodePathSegments(path: string): string {
	return path
		.split("/")
		.map((segment) => encodeURIComponent(segment))
		.join("/");
}

/**
 * Converts a user-typed local absolute path to a `file://` URL; returns null when the
 * input is not a local path.
 *
 * The URL is assembled by hand instead of `new URL("file://" + path)`: a Windows drive
 * path has a single slash (`E:/a/b`), and the naive form parses `E` as the host and the
 * rest as an invalid port. Three slashes are required.
 */
export function toLocalFileUrl(input: string): string | null {
	const raw = input.trim().replace(/\\/g, "/");
	if (!raw) return null;

	// UNC: //nas/share/a.html -> file://nas/share/a.html
	// The host must not contain a dot: `//example.com/a` is a protocol-relative URL, not a share.
	if (raw.startsWith("//")) {
		const [host, ...segments] = raw
			.slice(2)
			.split("/")
			.filter((segment) => segment);
		if (!host || !/^[^\s/?#.]+$/.test(host) || !segments.length) return null;
		return `file://${host}/${encodePathSegments(segments.join("/"))}`;
	}

	// Users occasionally type E://dir; collapse duplicate slashes (UNC was handled above).
	const value = raw.replace(/\/{2,}/g, "/");

	// Windows drive: E:/dir/a.html (backslashes were normalized above).
	if (/^[a-zA-Z]:\//.test(value)) {
		return `file:///${value.slice(0, 2)}/${encodePathSegments(value.slice(3))}`;
	}

	// POSIX absolute path: /Users/..., /home/...
	if (POSIX_PATH_PREFIX.test(value)) {
		return `file://${encodePathSegments(value)}`;
	}

	return null;
}

const IPV4_HOST = /^(?:\d{1,3}\.){3}\d{1,3}$/;

/** Distinguishes `host:8080` from a query that happens to contain a colon. */
function isValidPort(raw: string): boolean {
	if (!/^\d{1,5}$/.test(raw)) return false;
	const port = Number(raw);
	return port >= 1 && port <= 65535;
}

/**
 * Bare IPv6 literal (`::1`, `fe80::1`, `::ffff:127.0.0.1`). Requires `::` or at least
 * two colons; a single colon is host:port, not IPv6.
 */
function isIpv6Literal(host: string): boolean {
	if (!/^[0-9a-f:.]+$/i.test(host) || !host.includes(":")) return false;
	return host.includes("::") || (host.match(/:/g)?.length ?? 0) >= 2;
}

/**
 * Intranet suffixes: `.local` is mDNS, the rest are common home/office gateways. These
 * hosts almost always run http, so prefixing https only produces certificate errors.
 */
const INTRANET_SUFFIX = /\.(?:local|lan|home|internal)$/i;

/** Loopback / intranet host (127.0.0.1, localhost, ::1, nas.local) is a host even without a port. */
function isIntranetHost(host: string): boolean {
	return IPV4_HOST.test(host) || isIpv6Literal(host) || /^localhost$/i.test(host) || INTRANET_SUFFIX.test(host);
}

/** Domain shape (same rule as `looksLikeHost`); only treated as a host when a port is present. */
const DOMAIN_HOST = /^[^\s/]+\.[^\s]{2,}$/;

/** Single-label host (dev-box, my_nas) is indistinguishable from a word without a port. */
const SINGLE_LABEL_HOST = /^[a-z0-9][a-z0-9_-]*$/i;

/**
 * Chinese IMEs often produce full-width punctuation and digits (`：` `。` `１２７`).
 * Fold them to ASCII before retrying. `。` (U+3002) and `｡` (U+FF61) are outside
 * the FF01-FF5E block and need their own rule.
 */
function foldFullWidth(value: string): string {
	return value
		.replace(/[\uFF01-\uFF5E]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
		.replace(/\u3000/g, " ")
		.replace(/[\u3002\uFF61]/g, ".");
}

/** Contains a full-width character: a real domain never does, so it cannot be a host before folding. */
const FULL_WIDTH_CHAR = /[\uFF01-\uFF5E\u3000\u3002\uFF61]/;

/** Pure ASCII: a host that only appears after folding must satisfy this, or Chinese sentences become sites. */
function isAsciiText(value: string): boolean {
	return !/[^\x00-\x7F]/.test(value);
}

/** Splits authority into host and port; an invalid port returns null (search fallback). */
function splitAuthority(authority: string): { host: string; port: number | null } | null {
	if (authority.startsWith("[")) {
		// IPv6 literals require brackets ([::1]:3003).
		const end = authority.indexOf("]");
		if (end === -1) return null;
		const host = authority.slice(0, end + 1);
		const tail = authority.slice(end + 1);
		if (!tail) return { host, port: null };
		if (!tail.startsWith(":") || !isValidPort(tail.slice(1))) return null;
		return { host, port: Number(tail.slice(1)) };
	}
	const colon = authority.lastIndexOf(":");
	if (colon === -1) return { host: authority, port: null };
	const host = authority.slice(0, colon);
	if (!host || !isValidPort(authority.slice(colon + 1))) return null;
	return { host, port: Number(authority.slice(colon + 1)) };
}

/** Only 443 means https; every other explicit port is assumed to be a self-hosted http service. */
function schemeFor(port: number | null): "http" | "https" {
	return port === 443 ? "https" : "http";
}

interface ParseAddressOptions {
	/** Whether a bare domain (no port) is acceptable; disabled on the folded retry. */
	bareDomain: boolean;
	/** Whether the host must be pure ASCII; enabled on the folded retry. */
	asciiHostOnly: boolean;
}

/** One parse attempt: a navigable URL when the input looks like an address, otherwise null. */
function parseAddress(value: string, options: ParseAddressOptions): string | null {
	if (/^about:blank$/i.test(value)) return "about:blank";
	// Drive-letter shapes (E:/, E:\, E://) must be checked before schemes: otherwise E://out/a.html
	// is returned as a URL with scheme "e".
	const drivePath = /^[a-zA-Z]:[\\/]/.test(value);
	if (!drivePath && /^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value;
	// Local paths must be checked before looksLikeHost: a drive path is neither a scheme nor a domain.
	const localFile = toLocalFileUrl(value);
	if (localFile) return localFile;
	// Protocol-relative: //example.com/a -> https://example.com/a (UNC was claimed above).
	if (value.startsWith("//")) return `https:${value}`;

	// Host shape is judged only on the part before ? / # / /: `127.0.0.1:3003/api?x=1` keeps the port in authority.
	const pathIndex = value.search(/[/?#]/);
	const authority = pathIndex === -1 ? value : value.slice(0, pathIndex);
	const rest = pathIndex === -1 ? "" : value.slice(pathIndex);
	if (isIpv6Literal(authority)) return `http://[${authority}]${rest}`;

	const parsed = splitAuthority(authority);
	if (parsed) {
		const bareHost = parsed.host.startsWith("[") ? parsed.host.slice(1, -1) : parsed.host;
		const scheme = schemeFor(parsed.port);
		if (!options.asciiHostOnly || isAsciiText(bareHost)) {
			if (isIntranetHost(bareHost)) return `${scheme}://${value}`;
			if (parsed.port !== null && (DOMAIN_HOST.test(bareHost) || SINGLE_LABEL_HOST.test(bareHost))) {
				// Explicit ports are almost always self-hosted services; try http first like Chrome (except 443).
				return `${scheme}://${value}`;
			}
		}
	}

	const looksLikeHost = /^[^\s/]+\.[^\s]{2,}(\/.*)?$/.test(value) && !value.includes(" ");
	// A "domain" containing full-width characters is usually a sentence; only accept it after folding.
	if (options.bareDomain && looksLikeHost && !FULL_WIDTH_CHAR.test(value)) return `https://${value}`;
	return null;
}

/** Resolves omnibox input to a navigable URL: address when it looks like one, otherwise a search. */
export function resolveOmniboxInput(raw: string, searchBase: string = DEFAULT_SEARCH_BASE): string {
	const typed = raw.trim();
	if (!typed) return "";

	// Fold first as a rescue: `127。0。0。1`, `localhost：3003`.
	// After folding accept only strict host shapes (IP / localhost / intranet suffix / port / scheme / local path);
	// a bare domain that only appears after folding is rejected so `今天天气不错。明天更好` stays a sentence.
	const folded = foldFullWidth(typed);
	if (folded !== typed) {
		const rescued = parseAddress(folded, { bareDomain: false, asciiHostOnly: true });
		if (rescued) return rescued;
	}

	const direct = parseAddress(typed, { bareDomain: true, asciiHostOnly: false });
	if (direct) return direct;

	// Search the original input: the folded form must not rewrite the keywords.
	return `${searchBase}${encodeURIComponent(typed)}`;
}
