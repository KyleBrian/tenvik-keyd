/**
 * Accept only same-origin application paths for post-authentication redirects.
 *
 * Auth0's returnTo is a browser redirect, so it must never accept an absolute
 * URL or a protocol-relative URL supplied by a query string.
 */
export function safeReturnTo(
  value: string | string[] | null | undefined,
): string | null {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.startsWith("/\\")
  ) {
    return null;
  }

  try {
    const url = new URL(value, "https://tenvik.invalid");
    if (url.origin !== "https://tenvik.invalid") return null;
    // URL normalisation can turn /a/..//host into a protocol-relative path.
    if (url.pathname.startsWith("//")) return null;
    if (
      url.pathname === "/login" ||
      url.pathname === "/sign-up" ||
      url.pathname === "/onboarding/phone" ||
      url.pathname.startsWith("/auth/") ||
      url.pathname.startsWith("/api/auth/")
    ) {
      return null;
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/** The Auth0 callback must always pass through the platform session bridge. */
export function auth0BridgeReturnTo(next: string | null): string {
  return next
    ? `/api/auth/bridge?next=${encodeURIComponent(next)}`
    : "/api/auth/bridge";
}
