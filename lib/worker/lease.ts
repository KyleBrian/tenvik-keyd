/** Shared lease policy for the worker dispatcher and operator-triggered runs. */

export const JOB_LEASE_SECONDS = 240;
export const JOB_MAX_ATTEMPTS = 5;

/** A running job is protected only while its lease is still in the future. */
export function isJobLeaseActive(
  status: string,
  lockedUntil: Date | null,
  now: Date = new Date(),
): boolean {
  return (
    status === "running" &&
    lockedUntil !== null &&
    lockedUntil.getTime() > now.getTime()
  );
}

/** Missing leases from older rows are treated as expired and recoverable. */
export function isJobLeaseExpired(
  status: string,
  lockedUntil: Date | null,
  now: Date = new Date(),
): boolean {
  return (
    status === "running" &&
    (lockedUntil === null || lockedUntil.getTime() <= now.getTime())
  );
}
