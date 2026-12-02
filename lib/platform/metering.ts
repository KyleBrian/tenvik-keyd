/**
 * Tenvik platform subscriber metering.
 *
 * This measures distinct customer accounts currently receiving ISP service,
 * not invoices, payments, network sessions, or subscription rows.
 *
 * Policy:
 * - active and grace subscriptions count: both are in-service states in the
 *   existing provisioning and fair-use lifecycle.
 * - pending, suspended, expired and cancelled subscriptions do not count.
 * - ISP customer trials count when their service is active/grace; the ISP is
 *   still using Tenvik to provision and support that account.
 * - staff accounts count, matching Customer.isStaff's explicit domain rule:
 *   staff status suppresses invoicing, not subscriber/network reporting.
 * - one customer counts once even when they have multiple active services.
 *
 * Every database read runs under withTenant(), so RLS remains authoritative.
 */

import { withTenant, type TenantClient } from "@/lib/db";

export const BILLABLE_SUBSCRIPTION_STATUSES = ["active", "grace"] as const;

export function isBillableSubscription(
  status: string,
  endedAt: Date | null,
): boolean {
  return (
    endedAt === null &&
    BILLABLE_SUBSCRIPTION_STATUSES.includes(
      status as (typeof BILLABLE_SUBSCRIPTION_STATUSES)[number],
    )
  );
}

/**
 * Count distinct active customer accounts with at least one billable service.
 *
 * Customer.count is intentional: counting subscriptions would charge twice
 * when one customer has more than one service. The customer relation also
 * excludes duplicate active subscriptions for the same account.
 */
export async function billableSubscriberCountWithin(
  tx: TenantClient,
): Promise<number> {
  return tx.customer.count({
    where: {
      status: "active",
      subscriptions: {
        some: {
          status: { in: [...BILLABLE_SUBSCRIPTION_STATUSES] },
          endedAt: null,
        },
      },
    },
  });
}

/** Tenant-scoped entry point for platform metering callers. */
export async function billableSubscriberCount(
  tenantId: string,
): Promise<number> {
  return withTenant(tenantId, billableSubscriberCountWithin);
}


/**
 * UTC calendar date for a daily platform meter observation.
 * Using UTC avoids tenant/browser timezone differences creating duplicate
 * billing dates for the same platform-wide reporting day.
 */
export function utcMeterSnapshotDate(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Capture the billable-subscriber count for one UTC day.
 *
 * Re-running the daily job updates that day's observation rather than
 * creating a second row. This is an observation only: it does not decide
 * whether a future invoice uses the closing count, average, or peak.
 */
export async function captureBillableSubscriberSnapshot(
  tenantId: string,
  measuredAt: Date = new Date(),
): Promise<{ value: number; snapshotDate: Date }> {
  const snapshotDate = utcMeterSnapshotDate(measuredAt);
  const value = await withTenant(tenantId, async (tx) => {
    const count = await billableSubscriberCountWithin(tx);
    await tx.platformMeterSnapshot.upsert({
      where: {
        tenantId_metricKey_snapshotDate: {
          tenantId,
          metricKey: "billable_subscribers",
          snapshotDate,
        },
      },
      create: {
        tenantId,
        metricKey: "billable_subscribers",
        snapshotDate,
        value: BigInt(count),
        measuredAt,
      },
      update: {
        value: BigInt(count),
        measuredAt,
      },
    });
    return count;
  });

  return { value, snapshotDate };
}
