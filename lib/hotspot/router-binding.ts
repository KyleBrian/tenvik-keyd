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

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * RouterOS serves this local page before the customer reaches Tenvik. It
 * forwards the router login URL, original destination, CHAP bytes and the
 * registered router identity to the tenant's branded portal.
 */
export function buildRouterOsLoginHtml(
  portalUrl: string,
  routerId: string,
): string {
  const target = new URL(portalUrl);
  if (target.protocol !== "https:" || target.username || target.password) {
    throw new Error("The hotspot portal must use a credential-free HTTPS URL.");
  }
  const action = escapeHtmlAttribute(target.toString());
  const safeRouterId = escapeHtmlAttribute(routerId);
  return \`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Connecting to WiFi</title>
</head>
<body>
  <p>Connecting to your WiFi provider…</p>
  <form name="redirect" action="\${action}" method="get">
    <input type="hidden" name="routerId" value="\${safeRouterId}">
    <input type="hidden" name="link-login" value="$(link-login-only)">
    <input type="hidden" name="link-orig" value="$(link-orig)">
    <input type="hidden" name="chap-id" value="$(chap-id)">
    <input type="hidden" name="chap-challenge" value="$(chap-challenge)">
    <input type="hidden" name="mac" value="$(mac)">
    <input type="hidden" name="ip" value="$(ip)">
    <input type="hidden" name="username" value="$(username)">
  </form>
  <noscript><p>Enable JavaScript and reload to continue.</p></noscript>
  <script>document.forms.redirect.submit();</script>
</body>
</html>\`;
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
 * Accept RouterOS's link-orig URL directly. Older Tenvik portal links used
 * a base64 value, so retain that form as a compatibility fallback.
 */
export function hotspotDestination(value: string | null | undefined): string | null {
  if (!value) return null;
  const candidates = [value];
  try {
    const decoded = atob(value);
    if (decoded !== value) candidates.push(decoded);
  } catch {
    // The normal RouterOS link-orig value is a URL, not base64.
  }
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate);
      if (url.protocol !== "http:" && url.protocol !== "https:") continue;
      if (url.username || url.password) continue;
      return url.toString();
    } catch {
      // Try the legacy representation, then reject.
    }
  }
  return null;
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

/**
 * Accept RouterOS's link-orig URL directly. Older Tenvik portal links used
 * a base64 value, so retain that form as a compatibility fallback.
 */
function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * RouterOS serves this small local page before the customer reaches Tenvik.
 * It forwards the router's own login URL, original destination, CHAP bytes,
 * and the registered router identity to the tenant's branded portal.
 */
export function buildRouterOsLoginHtml(
  portalUrl: string,
  routerId: string,
): string {
  const target = new URL(portalUrl);
  if (target.protocol !== "https:" || target.username || target.password) {
    throw new Error("The hotspot portal must use a credential-free HTTPS URL.");
  }
  const action = escapeHtmlAttribute(target.toString());
  const safeRouterId = escapeHtmlAttribute(routerId);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Connecting to WiFi</title>
</head>
<body>
  <p>Connecting to your WiFi provider…</p>
  <form name="redirect" action="${action}" method="get">
    <input type="hidden" name="routerId" value="${safeRouterId}">
    <input type="hidden" name="link-login" value="$(link-login-only)">
    <input type="hidden" name="link-orig" value="$(link-orig)">
    <input type="hidden" name="chap-id" value="$(chap-id)">
    <input type="hidden" name="chap-challenge" value="$(chap-challenge)">
    <input type="hidden" name="mac" value="$(mac)">
    <input type="hidden" name="ip" value="$(ip)">
    <input type="hidden" name="username" value="$(username)">
  </form>
  <noscript><p>Enable JavaScript and reload to continue.</p></noscript>
  <script>document.forms.redirect.submit();</script>
</body>
</html>`;
}
