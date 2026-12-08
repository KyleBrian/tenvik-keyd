import { headers } from "next/headers";

/**
 * The origin the current request arrived on.
 *
 * WHY THIS EXISTS
 *
 * APP_URL is the address Safaricom calls, and it must be one fixed address:
 * a payment callback cannot follow an alias. But a person is not a payment
 * gateway. The operator may open the console on the deployment's main
 * host, on an alias, or on localhost, and the hotspot address they copy
 * from the page has to be an address that answers — the one they are
 * already using.
 *
 * So the console reads the address from the request it is serving, and
 * falls back to APP_URL only when the request has no host.
 *
 * The Host header is untrusted input. This value is shown to the operator
 * and written into their own router, and it is never used to authenticate
 * anybody or to build a payment callback.
 */
export async function requestOriginOrNull(): Promise<string | null> {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host");
  if (!host) return null;

  const forwardedProto = requestHeaders.get("x-forwarded-proto");
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
  const proto = forwardedProto?.split(",")[0]?.trim() || (local ? "http" : "https");

  try {
    return new URL(`${proto}://${host}`).origin;
  } catch {
    return null;
  }
}
