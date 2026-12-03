/**
 * The service period sold by a prepaid hotspot package.
 *
 * This is deliberately separate from RouterOS session-timeout: a customer
 * may reconnect several times during the package's access window.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

export function prepaidAccessPeriod(
  startedAt: Date,
  validityDays: number,
): { start: Date; end: Date } {
  if (
    !Number.isInteger(validityDays) ||
    validityDays < 1 ||
    validityDays > 3650
  ) {
    throw new RangeError("Prepaid validity must be a whole number of days from 1 to 3650.");
  }

  return {
    start: new Date(startedAt.getTime()),
    end: new Date(startedAt.getTime() + validityDays * DAY_MS),
  };
}


/** Backwards-compatible name for hotspot callers. */
export const hotspotAccessPeriod = prepaidAccessPeriod;

/** Credentials may only be returned for active, non-paused access. */
export function canDeliverHotspotAccess(
  status: string,
  suspendReason: string | null,
): boolean {
  return status === "active" && suspendReason === null;
}
