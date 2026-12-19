/** Convert a stored HotSpot byte quota to the UI's two-decimal GB value. */
export function hotspotDataLimitGigabytes(bytes: bigint): number {
  if (bytes <= 0n) return 0;
  const gibibyte = 1024n * 1024n * 1024n;
  // Plans store quotas rounded to hundredths of a GiB. Keep that precision
  // when converting back instead of truncating with integer BigInt division.
  return Number((bytes * 100n + gibibyte / 2n) / gibibyte) / 100;
}


const GIBIBYTE = 1024n * 1024n * 1024n;
const POSTGRES_BIGINT_MAX = 9_223_372_036_854_775_807n;

/**
 * Convert the package's fair-use allowance from GiB to stored bytes.
 * Zero means unlimited. Invalid or out-of-range input is rejected instead
 * of silently becoming zero (unlimited).
 *
 * Preserve the existing whole-GiB rounding used by the package form.
 */
export function fairUseAllowanceBytes(gigabytes: number): bigint | null {
  if (!Number.isFinite(gigabytes) || gigabytes < 0) return null;

  const rounded = Math.round(gigabytes);
  if (!Number.isSafeInteger(rounded)) return null;

  const bytes = BigInt(rounded) * GIBIBYTE;
  return bytes <= POSTGRES_BIGINT_MAX ? bytes : null;
}
