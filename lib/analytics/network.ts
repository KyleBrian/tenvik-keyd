/**
 * Network analytics.
 *
 * The platform analytics page answers "is the system working". This module
 * answers the question an ISP actually asks at ten in the morning: how much
 * traffic is on the network, who is using it, and by which kind of access.
 *
 * WHY IT IS SEPARATE FROM THE AUDIT LOG
 *
 * The audit log records what PEOPLE did — signed in, changed a plan, issued
 * a voucher. It is empty on a quiet day, and an empty panel is a panel that
 * teaches the reader nothing.
 *
 * The network's own record — bytes, sessions, access type — is never empty on
 * a live network. It is the data that actually describes the product: an ISP
 * is a pipe, and this is the shape of the water in it.
 *
 * THE THREE SHAPES
 *
 *   throughput  bytes per day, split by access type (PPPoE vs hotspot)
 *   sessions    sessions started per day, split by access type
 *   mix         where the bytes went, by access type and by plan
 *
 * The split matters more than the total. A network carrying 200 GB is doing
 * something different depending on whether it is 200 GB of PPPoE from
 * twenty-one subscribers or 200 GB of hotspot from a football match — and the
 * operator cannot price the second without knowing it happened.
 */


import { withTenant } from "@/lib/db";

/** The colours the chart palette already defines, by name. */
export const CHART_COLOURS = {
  viridian: "var(--c-chart-1)",
  copper: "var(--c-chart-2)",
  danger: "var(--c-chart-3)",
  neutral: "var(--c-chart-4)",
  blue: "var(--c-chart-5)",
} as const;

export interface NetworkDay {
  /** `YYYY-MM-DD`, in UTC. The key the series are bucketed by. */
  date: string;
  /** The short label under the axis: "12 Nov". */
  label: string;
  /** Bytes in, by access type. */
  bytesIn: Record<string, number>;
  bytesOut: Record<string, number>;
  /** Sessions started, by access type. */
  sessions: Record<string, number>;
  /** Seconds of connected time, by access type. */
  seconds: Record<string, number>;
}

export interface NetworkAnalytics {
  window: { days: number; label: string };
  days: NetworkDay[];
  /** Total bytes by access type, for the mix strip. */
  byAccess: Array<{ label: string; value: number; color: string }>;
  /** The busiest access type by bytes, named for the caption. */
  busiest: { label: string; bytes: number } | null;
  /** Sessions in the window. */
  totalSessions: number;
  /** Seconds of connected time in the window. */
  totalSeconds: number;
}

/** The access types the platform records, and how each is named. */
export const ACCESS_LABELS: Record<string, string> = {
  pppoe: "PPPoE",
  hotspot: "Hotspot",
  vlan: "VLAN",
  unknown: "Other",
};

/** The order the access types appear in a legend. */
export const ACCESS_ORDER = ["pppoe", "hotspot", "vlan", "unknown"];

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function dayLabel(date: Date): string {
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function emptyCounts(): Record<string, number> {
  return {};
}

function add(
  into: Record<string, number> | Map<string, number>,
  key: string,
  amount: number,
): void {
  if (into instanceof Map) {
    into.set(key, (into.get(key) ?? 0) + amount);
    return;
  }
  into[key] = (into[key] ?? 0) + amount;
}

/**
 * Read the network's own record for a window.
 *
 * The window is a number of DAYS, not a calendar month, because the same
 * question is asked over seven, thirty and ninety days and the answer has to
 * be comparable between them.
 */
export async function networkAnalytics(
  tenantId: string,
  days = 30,
): Promise<NetworkAnalytics> {
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  since.setUTCDate(since.getUTCDate() - (days - 1));

  const rows = await withTenant(tenantId, (tx) =>
    tx.networkSessionLog.findMany({
      where: { startedAt: { gte: since } },
      select: {
        accessType: true,
        bytesIn: true,
        bytesOut: true,
        seconds: true,
        startedAt: true,
        subscriberId: true,
      },
    }),
  );

  // The buckets are built for every day in the window, so a day with no
  // traffic is a day at zero on the chart rather than a gap in it. A gap in
  // a traffic chart reads as "the data stopped"; a zero reads as "the
  // network was quiet", which is the truth.
  const buckets = new Map<string, NetworkDay>();
  for (let i = 0; i < days; i++) {
    const date = new Date(since);
    date.setUTCDate(date.getUTCDate() + i);
    const key = dayKey(date);
    buckets.set(key, {
      date: key,
      label: dayLabel(date),
      bytesIn: emptyCounts(),
      bytesOut: emptyCounts(),
      sessions: emptyCounts(),
      seconds: emptyCounts(),
    });
  }

  const totals = new Map<string, number>();

  for (const row of rows) {
    const key = dayKey(row.startedAt);
    const bucket = buckets.get(key);
    if (!bucket) continue;

    const access = row.accessType || "unknown";
    const inBytes = Number(row.bytesIn ?? 0);
    const outBytes = Number(row.bytesOut ?? 0);

    add(bucket.bytesIn, access, inBytes);
    add(bucket.bytesOut, access, outBytes);
    add(bucket.sessions, access, 1);
    add(bucket.seconds, access, Number(row.seconds ?? 0));
    add(totals, access, inBytes + outBytes);
  }

  const days_ = Array.from(buckets.values());

  const byAccess = ACCESS_ORDER.filter((key) => (totals.get(key) ?? 0) > 0).map(
    (key) => ({
      label: ACCESS_LABELS[key] ?? key,
      value: totals.get(key) ?? 0,
      color:
        key === "pppoe"
          ? CHART_COLOURS.viridian
          : key === "hotspot"
            ? CHART_COLOURS.copper
            : CHART_COLOURS.neutral,
    }),
  );

  const busiestEntry = byAccess.length
    ? byAccess.reduce((a, b) => (b.value > a.value ? b : a))
    : null;

  const totalSessions = rows.length;
  const totalSeconds = rows.reduce((s, r) => s + Number(r.seconds ?? 0), 0);

  return {
    window: { days, label: `${days} days` },
    days: days_,
    byAccess,
    busiest: busiestEntry
      ? { label: busiestEntry.label, bytes: busiestEntry.value }
      : null,
    totalSessions,
    totalSeconds,
  };
}

/**
 * Format a byte count the way an operator reads it.
 *
 * Binary units, because the router says GiB and the plan says "20 Mbps".
 * The number is written the same way the plan limit is written: one decimal
 * place, so "9.4 GB" and "10.0 GB" are the same shape and can be compared by
 * eye.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  const exponent = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const value = bytes / 1024 ** exponent;
  const digits = exponent === 0 ? 0 : value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[exponent]}`;
}
