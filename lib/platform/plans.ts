/**
 * Tenvik's own commercial plans.
 *
 * These are the plans an ISP buys from Tenvik — not the packages the ISP
 * sells to its customers. One source, used by the pricing page and by the
 * subscriber allowance the platform enforces.
 *
 * THE PRICES ARE OFFICIAL
 *
 * Starter, Growth and Scale, in Kenyan shillings, billed monthly, with a
 * subscriber allowance that is a hard limit rather than a suggestion. A
 * tenant that goes over the allowance keeps working for seven days while it
 * is told about it, and is then held at the limit until it moves up.
 */

export const GRACE_DAYS = 7;

/** Kenya has no cents in practice; prices are whole shillings. */
const KES = (shillings: number) => BigInt(shillings) * 100n;

export type PlatformTierCode = "starter" | "growth" | "scale";

export interface PlatformTier {
  code: PlatformTierCode;
  /** Bumped when the terms change. A published version never changes. */
  version: number;
  name: string;
  priceMinor: bigint;
  includedSubscribers: number;
  summary: string;
  includes: string[];
  onboarding: string;
  /** Feature switches the platform reads for this tier. */
  entitlements: {
    schemaVersion: 1;
    features: Record<string, boolean>;
    limits: Record<string, number>;
  };
}

export const PLATFORM_TIERS: readonly PlatformTier[] = [
  {
    code: "starter",
    version: 1,
    name: "Starter",
    priceMinor: KES(600),
    includedSubscribers: 250,
    summary: "For an operator getting the billing and the network in one place.",
    includes: [
      "A ledger that always balances, and bills that run themselves",
      "M-Pesa collection, by request or by paybill",
      "MikroTik discovery, connection and provisioning",
      "Hotspot vouchers, packages and a portal on your own domain",
      "Usage tracking, and limits the network enforces",
      "Customer portal",
    ],
    onboarding: "Self-hosted setup is KES 5,000 once. Managed setup is included.",
    entitlements: {
      schemaVersion: 1,
      features: {
        "billing.invoices": true,
        "network.radius": true,
        "hotspot.portal": true,
        "reports.export": true,
        "notifications.whatsapp": false,
        "support.priority": false,
      },
      limits: {},
    },
  },
  {
    code: "growth",
    version: 1,
    name: "Growth",
    priceMinor: KES(1200),
    includedSubscribers: 1500,
    summary: "For an operator whose book has outgrown one person's memory.",
    includes: [
      "A ledger that always balances, and bills that run themselves",
      "M-Pesa collection, by request or by paybill",
      "MikroTik discovery, connection and provisioning",
      "Hotspot vouchers, packages and a portal on your own domain",
      "Usage tracking, and limits the network enforces",
      "Customer portal",
      "WhatsApp notifications",
      "KRA eTIMS invoices, submitted for you",
      "Your own KRA device, registered against your own TIN",
      "Priority support, one business day",
    ],
    onboarding: "Self-hosted setup is KES 12,000 once. Managed setup is included.",
    entitlements: {
      schemaVersion: 1,
      features: {
        "billing.invoices": true,
        "network.radius": true,
        "hotspot.portal": true,
        "reports.export": true,
        "notifications.whatsapp": true,
        "support.priority": true,
      },
      limits: {},
    },
  },
  {
    code: "scale",
    version: 1,
    name: "Scale",
    priceMinor: KES(2500),
    includedSubscribers: 5000,
    summary: "For a regional operator with several sites and a finance team.",
    includes: [
      "A ledger that always balances, and bills that run themselves",
      "M-Pesa collection, by request or by paybill",
      "MikroTik discovery, connection and provisioning",
      "Hotspot vouchers, packages and a portal on your own domain",
      "Usage tracking, and limits the network enforces",
      "Customer portal",
      "WhatsApp notifications",
      "KRA eTIMS invoices, submitted for you",
      "Your own KRA device, registered against your own TIN",
      "Priority support, same-day response",
      "A named engineer for incidents",
      "Help with the KRA certification process",
    ],
    onboarding: "Self-hosted setup is KES 25,000 once. Managed setup is included.",
    entitlements: {
      schemaVersion: 1,
      features: {
        "billing.invoices": true,
        "network.radius": true,
        "hotspot.portal": true,
        "reports.export": true,
        "notifications.whatsapp": true,
        "support.priority": true,
      },
      limits: {},
    },
  },
] as const;

/**
 * Costs outside the monthly Tenvik platform subscription.
 * These apply independently of the selected plan.
 */
export const ADDITIONAL_COSTS = [
  "KRA eTIMS certification is an external process with its own cost and lead time.",
  "Message-provider charges are passed through at cost.",
  "M-Pesa and other payment-provider charges are set by the payment provider.",
  "Self-hosted infrastructure is a separate operating cost.",
  "Routers, radios, fibre, field work and network management are your ISP's responsibility.",
] as const;

export function tierByCode(code: string): PlatformTier | null {
  return PLATFORM_TIERS.find((tier) => tier.code === code) ?? null;
}

/** The tier above the given one, or null when it is already the top tier. */
export function nextTier(current: PlatformTier): PlatformTier | null {
  const index = PLATFORM_TIERS.findIndex((tier) => tier.code === current.code);
  if (index < 0 || index >= PLATFORM_TIERS.length - 1) return null;
  return PLATFORM_TIERS[index + 1] ?? null;
}

/** The smallest tier whose allowance covers a subscriber count. */
export function tierForSubscribers(count: number): PlatformTier {
  return (
    PLATFORM_TIERS.find((tier) => count <= tier.includedSubscribers) ??
    PLATFORM_TIERS[PLATFORM_TIERS.length - 1]!
  );
}

export type AllowanceState = "within" | "grace" | "over";

export interface AllowanceVerdict {
  state: AllowanceState;
  /** When the grace ends. Only set for "grace" and "over". */
  graceEndsAt: Date | null;
}

/**
 * Decide where a tenant stands against its allowance.
 *
 * Within the allowance is normal. Over it starts a seven-day grace, counted
 * from the first time it happened rather than from every request, so a busy
 * afternoon does not restart the clock. Past the grace, the account is
 * over: new subscribers are refused until the book shrinks or the plan
 * moves up.
 *
 * Pure, so the rule is testable without a database or a clock.
 */
export function allowanceVerdict(input: {
  limit: number;
  used: number;
  graceStartedAt: Date | null;
  now: Date;
}): AllowanceVerdict {
  const { limit, used, graceStartedAt, now } = input;

  if (used <= limit) return { state: "within", graceEndsAt: null };

  const startedAt = graceStartedAt ?? now;
  const graceEndsAt = new Date(startedAt.getTime() + GRACE_DAYS * 86_400_000);

  return now.getTime() >= graceEndsAt.getTime()
    ? { state: "over", graceEndsAt }
    : { state: "grace", graceEndsAt };
}
