/**
 * Shared policy for revocable Tenvik operator sessions.
 *
 * Sessions use a sliding 14-day expiry. The raw bearer token remains in the
 * HTTP-only cookie; renewal only extends the matching, still-live database row.
 */
export const SESSION_TTL_DAYS = 14;
export const SESSION_TTL_MS = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;

/** Renew while the app is active, without making a request on every page view. */
export const SESSION_RENEW_INTERVAL_MS = 12 * 60 * 60 * 1000;

export function sessionExpiryFrom(now: Date = new Date()): Date {
  return new Date(now.getTime() + SESSION_TTL_MS);
}
