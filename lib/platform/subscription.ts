/**
 * The authoritative Tenvik subscription for one ISP workspace.
 *
 * This is deliberately separate from ISP customer subscriptions. It resolves
 * the package Tenvik sells to the operator; it never changes network access.
 */
import { withTenant } from "@/lib/db";

export type PlatformSubscriptionState =
  | "unassigned"
  | "pending"
  | "trialing"
  | "active"
  | "past_due"
  | "expired"
  | "canceled";

export function derivePlatformSubscriptionState(input: {
  status: string;
  trialEndsAt: Date | null;
  trialConvertedAt: Date | null;
  currentPeriodEnd: Date | null;
  now?: Date;
}): PlatformSubscriptionState {
  const now = input.now ?? new Date();

  if (input.status === "trialing") {
    if (input.trialConvertedAt) return "active";
    const endsAt = input.trialEndsAt ?? input.currentPeriodEnd;
    return endsAt && endsAt.getTime() <= now.getTime()
      ? "expired"
      : "trialing";
  }

  if (input.status === "active") {
    if (input.currentPeriodEnd && input.currentPeriodEnd.getTime() <= now.getTime()) {
      return "expired";
    }
    return "active";
  }

  if (
    input.status === "pending" ||
    input.status === "past_due" ||
    input.status === "canceled" ||
    input.status === "expired"
  ) {
    return input.status;
  }

  return "unassigned";
}

/**
 * Resolve the latest subscription and its immutable plan version for a
 * workspace. All reads run under the tenant RLS context.
 */
export async function resolvePlatformSubscription(
  tenantId: string,
  now: Date = new Date(),
) {
  return withTenant(tenantId, async (tx) => {
    const [subscription, trial] = await Promise.all([
      tx.platformSubscription.findFirst({
        where: { tenantId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include: { planVersion: true },
      }),
      tx.platformTrial.findUnique({
        where: { tenantId },
        select: { endsAt: true, convertedAt: true },
      }),
    ]);

    if (!subscription) {
      return { state: "unassigned" as const, subscription: null };
    }

    return {
      state: derivePlatformSubscriptionState({
        status: subscription.status,
        trialEndsAt: trial?.endsAt ?? null,
        trialConvertedAt: trial?.convertedAt ?? null,
        currentPeriodEnd: subscription.currentPeriodEnd,
        now,
      }),
      subscription,
    };
  });
}
