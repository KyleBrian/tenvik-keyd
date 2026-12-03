import { createHash } from "node:crypto";

/**
 * Validate the browser hand-off from a MikroTik hotspot against a router
 * already registered to the tenant. The query string is customer-controlled;
 * it is never itself an authority for where credentials are sent.
 */

export interface HotspotRouterAddress {
  ipAddress: string | null;
  nasName: string;
}

function normaliseHost(value: string | null | undefined): string | null {
  if (!value) return null;
  const candidate = value.trim().toLowerCase();
  if (!candidate) return null;

  // Router records may contain either a bare address or host:port.
  try {
    if (candidate.includes("://")) return new URL(candidate).hostname.toLowerCase();
    return new URL(`http://${candidate}`).hostname.toLowerCase();
  } catch {
    return candidate.replace(/^\[|\]$/g, "");
  }
}

/** The hostname in MikroTik's link-login URL, or null when it is malformed. */
export function hotspotRouterHost(linkLogin: string | null | undefined): string | null {
  if (!linkLogin) return null;
  try {
    const url = new URL(linkLogin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** True only when the redirect host is an address recorded for this router. */
export function matchesHotspotRouterHost(
  linkLogin: string | null | undefined,
  router: HotspotRouterAddress,
): boolean {
  const host = hotspotRouterHost(linkLogin);
  if (!host) return false;
  return [router.ipAddress, router.nasName]
    .map(normaliseHost)
    .some((known) => known !== null && known === host);
}

/**
 * A safe RouterOS login action. Preserve the router's port, but discard all
 * query/hash material supplied by the browser. Credentials are submitted in
 * a POST body by the portal component, never placed in the URL.
 */
export function validatedRouterLoginUrl(
  linkLogin: string | null | undefined,
  router: HotspotRouterAddress | null,
): string | null {
  if (!router || !matchesHotspotRouterHost(linkLogin, router) || !linkLogin) {
    return null;
  }

  try {
    const source = new URL(linkLogin);
    // Do not let a forged link-login value redirect credentials to an
    // arbitrary service listening on another port of the registered host.
    if (source.port) return null;
    if (source.pathname !== "/login" && source.pathname !== "/login/") return null;
    source.pathname = "/login";
    source.search = "";
    source.hash = "";
    return source.toString();
  } catch {
    return null;
  }
}

/**
 * Decode RouterOS CHAP variables.
 *
 * RouterOS renders binary CHAP values as concatenated three-digit octal
 * escapes (for example, \371). Some integrations may pass the raw byte
 * string instead, so accept either representation.
 */
function routerOsChapBytes(value: string): Buffer | null {
  if (value.includes("\\")) {
    const octets = value.match(/\\[0-7]{3}/g);
    if (!octets || octets.join("") !== value) return null;
    return Buffer.from(octets.map((octet) => parseInt(octet.slice(1), 8)));
  }
  return Buffer.from(value, "latin1");
}

/**
 * Build the password field required by RouterOS HTTP-CHAP:
 * MD5(chap-id || password || chap-challenge).
 *
 * Never fall back to sending the plain password when the challenge is
 * missing or malformed. The caller must show the manual login fallback.
 */
export function routerOsChapResponse(
  chapId: string | null | undefined,
  password: string,
  chapChallenge: string | null | undefined,
): string | null {
  if (!chapId || !password || !chapChallenge) return null;
  const identifier = routerOsChapBytes(chapId);
  const challenge = routerOsChapBytes(chapChallenge);
  if (!identifier || identifier.length !== 1 || !challenge || challenge.length !== 16) {
    return null;
  }
  return createHash("md5")
    .update(Buffer.concat([identifier, Buffer.from(password, "utf8"), challenge]))
    .digest("hex");
}

/** MikroTik encodes the intended post-login destination as base64. */
export function hotspotDestination(encoded: string | null | undefined): string | null {
  if (!encoded) return null;
  try {
    const decoded = atob(encoded);
    const url = new URL(decoded);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}
