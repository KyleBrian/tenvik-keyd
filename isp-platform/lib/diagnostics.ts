/**
 * Who is allowed to see the inside of a deployment.
 *
 * A running server knows things a visitor must not: whether the database
 * password is wrong, which host it points at, which environment variables are
 * missing. All of that is useful to whoever owns the deployment and is a gift
 * to somebody probing it.
 *
 * So it is split in two.
 *
 * The public answer is generic — "the service is temporarily unavailable" —
 * and the detailed answer is behind a token. The token is a random string the
 * owner puts in the environment, so proving you have it proves you are the
 * owner. A request that fails the check gets a 404 rather than a 403,
 * because a 403 confirms the endpoint exists.
 *
 * Outside production the token is not required. A developer running this
 * locally should not have to set up a secret to read their own configuration.
 */

/** The header the token is sent in. */
export const DIAGNOSTIC_HEADER = "x-diagnostic-token";

/** The environment variable the token lives in. */
export const DIAGNOSTIC_TOKEN_ENV = "DIAGNOSTIC_TOKEN";

export function diagnosticToken(): string | null {
  const value = process.env[DIAGNOSTIC_TOKEN_ENV];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Is this request allowed the detailed answer?
 *
 * If a token is configured, the request must present it. If no token is
 * configured, only a non-production build gets the detail — a production
 * deployment with no token has no diagnostics at all, which is the safe
 * default when somebody forgets to set one.
 */
export function hasDiagnosticAccess(request: Request): boolean {
  const configured = diagnosticToken();

  if (!configured) {
    return process.env.NODE_ENV !== "production";
  }

  const supplied = request.headers.get(DIAGNOSTIC_HEADER);
  if (!supplied) return false;

  return supplied.length === configured.length && supplied === configured;
}
