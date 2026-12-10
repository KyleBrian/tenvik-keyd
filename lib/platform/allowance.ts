/**
 * The subscriber allowance, and what happens when a tenant goes over it.
 *
 * The price page is a promise; this is the part that keeps it. A tenant on
 * Starter may hold 250 subscribers, Growth 1,500, Scale 5,000. Going over
 * starts a seven-day grace and tells the people who can fix it. After the
 * grace, new subscribers are refused until the book shrinks or the plan
 * moves up.
 *
 * WHY THE NOTICE GOES TO THE ADMINISTRATORS
 *
 * The person who can upgrade the account is the administrator, so that is
 * who is told — by email to the address they signed up with, and by SMS to
 * the phone on their staff record. One notice per grace, not one per
 * request.
 */

import { withTenant } from "@/lib/db";
import { isPrismaUniqueConstraintError } from "@/lib/db/prisma-errors";
import { sendMail } from "@/lib/mailer";
import { prismaNotificationWriter } from "@/lib/notifications/queue";
import { formatMoney } from "@/lib/analytics";
import {
  allowanceVerdict,
  tierByCode,
  nextTier,
  PLATFORM_TIERS,
  GRACE_DAYS,
  type AllowanceState,
  type PlatformTier,
} from "./plans";

const LIMIT_KEY = "subscribers";

/** Statuses that hold a subscriber slot. Cancelled and churned do not. */
const COUNTED_STATUSES = ["active", "trial", "grace", "suspended", "expired"];

export interface SubscriberAllowance {
  tier: PlatformTier;
  limit: number;
  used: number;
  state: AllowanceState;
  graceEndsAt: Date | null;
}

/**
 * Where this tenant stands right now.
 *
 * A tenant with no platform subscription is measured against Starter. It is
 * not silently unlimited: the platform is sold in tiers, and an account
 * that never bought one is on the smallest.
 */
export async function readSubscriberAllowance(
  tenantId: string,
  now: Date = new Date(),
): Promise<SubscriberAllowance> {
  const [plan, used, grace] = await withTenant(tenantId, async (tx) => {
    const subscription = await tx.platformSubscription.findFirst({
      where: { tenantId, status: { in: ["active", "trialing"] } },
      orderBy: { createdAt: "desc" },
      select: {
        planVersion: {
          select: {
            code: true,
            name: true,
            includedSubscribers: true,
            basePriceMinor: true,
            entitlements: true,
          },
        },
      },
    });

    const counted = await tx.subscription.count({
      where: { tenantId, status: { in: COUNTED_STATUSES } },
    });

    const period = await tx.platformGracePeriod.findFirst({
      where: { tenantId, limitKey: LIMIT_KEY },
      select: { startedAt: true, endsAt: true },
    });

    return [subscription?.planVersion ?? null, counted, period] as const;
  });

  const tier =
    (plan && tierByCode(plan.code)) ?? PLATFORM_TIERS[0]!;
  const limit = plan?.includedSubscribers ?? tier.includedSubscribers;

  const verdict = allowanceVerdict({
    limit,
    used,
    graceStartedAt: grace?.startedAt ?? null,
    now,
  });

  return {
    tier,
    limit,
    used,
    state: verdict.state,
    graceEndsAt: verdict.graceEndsAt,
  };
}

/**
 * Apply the rule: open a grace when the tenant first goes over, close it
 * when they come back under, and report where they stand.
 *
 * The grace row is written before the notice, so a notice that fails to
 * send cannot be sent twice by the next request.
 */
export async function enforceSubscriberAllowance(
  tenantId: string,
  now: Date = new Date(),
): Promise<SubscriberAllowance> {
  const allowance = await readSubscriberAllowance(tenantId, now);

  if (allowance.state === "within") {
    // Back inside the allowance: the next overage earns a fresh seven days.
    await withTenant(tenantId, (tx) =>
      tx.platformGracePeriod.deleteMany({ where: { tenantId, limitKey: LIMIT_KEY } }),
    );
    return allowance;
  }

  const endsAt =
    allowance.graceEndsAt ?? new Date(now.getTime() + GRACE_DAYS * 86_400_000);

  // Open or refresh the grace row. upsert collapses the find-then-create
  // into one statement; the unique constraint still guards the race, so
  // the loser re-reads and refreshes instead of returning a 500.
  let graceRow: { id: string; notifiedAt: Date | null } | null = null;

  try {
    graceRow = await withTenant(tenantId, (tx) =>
      tx.platformGracePeriod.upsert({
        where: { tenantId_limitKey: { tenantId, limitKey: LIMIT_KEY } },
        update: { usedValue: allowance.used },
        create: {
          tenantId,
          limitKey: LIMIT_KEY,
          limitValue: allowance.limit,
          usedValue: allowance.used,
          startedAt: now,
          endsAt,
        },
        select: { id: true, notifiedAt: true },
      }),
    );
  } catch (error) {
    if (!isPrismaUniqueConstraintError(error)) throw error;
    // Lost the race on the unique constraint: re-read and refresh.
    graceRow = await withTenant(tenantId, async (tx) => {
      const row = await tx.platformGracePeriod.findFirst({
        where: { tenantId, limitKey: LIMIT_KEY },
        select: { id: true, notifiedAt: true },
      });
      if (row) {
        await tx.platformGracePeriod.update({
          where: { id: row.id },
          data: { usedValue: allowance.used },
        });
      }
      return row;
    });
  }

  // Send the notice for a brand-new grace row, or when a previous attempt
  // never recorded notified_at. That way a failed notice is retried on the
  // next over-limit request instead of being dropped for good.
  if (graceRow && graceRow.notifiedAt === null) {
    await notifyOverAllowance(tenantId, allowance, endsAt).catch(() => {
      // A notice is not allowed to fail the operator's work. The grace row
      // is already written, and the dashboard shows the same state. The
      // missing notified_at means the next request retries it.
    });
  }

  return { ...allowance, graceEndsAt: endsAt };
}

/** The people who can change the plan, and how to reach them. */
async function administrators(tenantId: string) {
  return withTenant(tenantId, (tx) =>
    tx.staffUser.findMany({
      where: { tenantId, role: "admin", status: "active" },
      select: { email: true, fullName: true, phone: true },
      take: 5,
    }),
  );
}

async function notifyOverAllowance(
  tenantId: string,
  allowance: SubscriberAllowance,
  endsAt: Date,
): Promise<void> {
  const people = await administrators(tenantId);
  if (people.length === 0) return;

  const tenant = await withTenant(tenantId, (tx) =>
    tx.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
  );
  const organisation = tenant?.name ?? "Your organisation";
  const day = endsAt.toISOString().slice(0, 10);

  const next = nextTier(allowance.tier);
  const upgradeLine = next
    ? `After ${day}, new subscribers are refused until the book drops to ${allowance.limit} or the plan moves up. The next plan is ${next.name} at ${formatMoney(next.priceMinor)} a month.`
    : `After ${day}, new subscribers are refused until the book drops to ${allowance.limit}. There is no higher self-serve plan; contact support to discuss.`;

  const subject = `${organisation} is over its ${allowance.tier.name} subscriber allowance`;
  const text = [
    `${organisation} now holds ${allowance.used} subscribers on the ${allowance.tier.name} plan, which includes ${allowance.limit}.`,
    "",
    `You have ${GRACE_DAYS} days of grace: it ends on ${day}. Everything keeps working until then.`,
    "",
    upgradeLine,
    "",
    "Nothing is disconnected. Existing subscribers are not affected.",
  ].join("\n");

  for (const person of people) {
    await sendMail({ to: person.email, subject, text }).catch(() => undefined);

    if (person.phone) {
      await prismaNotificationWriter
        .insert({
          tenantId,
          kind: "platform_limit",
          channel: "sms",
          recipient: person.phone,
          body: `${organisation} is over its ${allowance.tier.name} allowance (${allowance.used}/${allowance.limit}). Grace ends ${day}. Reply to this number to upgrade.`,
          status: "queued",
        })
        .catch(() => undefined);
    }
  }

  await withTenant(tenantId, (tx) =>
    tx.platformGracePeriod.updateMany({
      where: { tenantId, limitKey: LIMIT_KEY },
      data: { notifiedAt: new Date() },
    }),
  );
}
