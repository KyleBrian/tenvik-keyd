/** Format a plan's configured rate without rounding sub-megabit speeds up. */
export function formatPortalRate(kbps: number): string {
  if (!Number.isFinite(kbps) || kbps <= 0) return "0 Kbps";
  if (kbps >= 1000) {
    const mbps = Number((kbps / 1000).toFixed(1));
    return `${mbps} Mbps`;
  }
  return `${Math.round(kbps).toLocaleString("en-KE")} Kbps`;
}
