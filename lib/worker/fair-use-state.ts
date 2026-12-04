const FASTTRACK_DEGRADATION_PREFIX = "Fair-use degraded: FastTrack is enabled.";

/** True when the provisioning error contains a FastTrack fair-use warning. */
export function hasFastTrackDegradation(lastError: string | null | undefined): boolean {
  return Boolean(
    lastError?.split(/\r?\n/).some((line) => line.startsWith(FASTTRACK_DEGRADATION_PREFIX)),
  );
}

/** Remove only FastTrack fair-use warnings, retaining unrelated diagnostics. */
export function clearFastTrackDegradation(lastError: string | null | undefined): string | null {
  const remaining = lastError
    ?.split(/\r?\n/)
    .filter((line) => !line.startsWith(FASTTRACK_DEGRADATION_PREFIX))
    .join("\n")
    .trim();
  return remaining || null;
}

/** Replace a prior FastTrack warning instead of growing lastError on every poll. */
export function mergeFastTrackDegradation(
  lastError: string | null | undefined,
  detail: string,
): string {
  const retained = clearFastTrackDegradation(lastError);
  return [retained, detail].filter(Boolean).join("\n").slice(-2000);
}
