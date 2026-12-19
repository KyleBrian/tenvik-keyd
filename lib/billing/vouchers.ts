/**
 * Hotspot vouchers: the codes an operator sells at the counter.
 *
 * A voucher is prepaid access for somebody who will not open an account.
 * They buy a code, they type it into the hotspot login page, and they get
 * wifi for an hour or a day. It is how a Kenyan ISP sells to the person
 * who only wants wifi for the length of a football match.
 *
 * The thing that makes a voucher worth selling is that it works without
 * paperwork. So the platform has to be able to do three things at once:
 *
 *   1. make a batch of codes, so the operator can sell them off the shelf
 *   2. turn a code into a subscriber when somebody pays for it
 *   3. leave the router with the account the subscriber is going to use
 *
 * The third one is where a voucher differs from a normal subscription. A
 * normal subscriber is created by the office and provisioned by the
 * background worker into RADIUS. A voucher subscriber is created at the
 * counter, in front of the person, and their hotspot account has to exist
 * on the router before they walk out of the door — otherwise they type the
 * code at the hotspot login and it is rejected because nobody created
 * anything.
 *
 * So the account name is DERIVED from the voucher code. The same code
 * always maps to the same router account, which means a redemption that
 * half-failed can be finished by running it again, and it means the
 * operator can look at the router and recognise whose account it is.
 *
 * The codes are read aloud at a counter and typed on a phone keyboard, so
 * they avoid the characters people get wrong: no O/0, no I/1/L, and they
 * are grouped in fours so they can be written down.
 */

import { randomInt } from "node:crypto";
import { withTenant } from "@/lib/db";
import { priceForSalesChannel } from "@/lib/plans/pricing";
import { hashSecret, secretContext } from "@/lib/crypto";

/**
 * The alphabet a voucher code is drawn from.
 *
 * 0/O and 1/I/L are left out. A code read at a counter and typed on a
 * phone is written down and retyped, and those pairs are the ones people
 * get wrong. What is left is 31 characters, which is still far more than
 * enough for a batch of a few thousand.
 */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** How many characters in each half of the code. */
const GROUP = 4;

/** How many groups a code has. */
const GROUPS = 2;

/**
 * Make a voucher code.
 *
 * The randomness comes from the platform's crypto source, not from
 * Math.random, because a code is a bearer token for money.
 */
export function generateVoucherCode(): string {
  const halves: string[] = [];
  for (let g = 0; g < GROUPS; g++) {
    let half = "";
    for (let i = 0; i < GROUP; i++) {
      half += ALPHABET[randomInt(ALPHABET.length)];
    }
    halves.push(half);
  }
  return halves.join("-");
}

/** The code as the operator would type it: no dashes, no lowercase. */
export function normaliseVoucherCode(input: string): string {
  return input
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/**
 * HMAC lookup key for a voucher bearer code. The raw code is encrypted
 * separately for authorized print/export; this hash is what the database
 * stores in the unique lookup column.
 */
export function hashVoucherCode(tenantId: string, code: string): string {
  return hashSecret(normaliseVoucherCode(code), {
    context: secretContext(tenantId, "voucher_code"),
  });
}

/**
 * Is this string shaped like a voucher code?
 *
 * Used to tell a typo from a real code before the database is touched, so
 * the operator gets "that is not a code" rather than "that code has
 * already been used" for what is really a mistyped character.
 */
export function looksLikeVoucherCode(input: string): boolean {
  const normalised = normaliseVoucherCode(input);
  if (normalised.length !== GROUP * GROUPS) return false;
  for (const char of normalised) {
    if (!ALPHABET.includes(char)) return false;
  }
  return true;
}

/**
 * The account name a voucher's subscriber gets on the router.
 *
 * Derived from the code, so it is stable, and prefixed so that an account
 * on the router can be traced back to a voucher without a lookup table.
 */
export function voucherAccountName(code: string): string {
  return `v${normaliseVoucherCode(code).toLowerCase()}`;
}

/**
 * The radius username a redeemed voucher gets.
 *
 * The same derivation as the router account, so one name identifies the
 * subscriber on both sides of the wire.
 */
export function voucherRadiusUsername(code: string): string {
  return voucherAccountName(code);
}

/** How long an unused voucher code can be redeemed, in days. */
export type VoucherValidityDays = 1 | 7 | 30;

/** The last date an unused voucher code can be redeemed. */
export function voucherExpiry(
  now: Date,
  days: VoucherValidityDays,
): Date {
  const expiry = new Date(now);
  expiry.setUTCDate(expiry.getUTCDate() + days);
  return expiry;
}

/**
 * The status an operator should see for a voucher.
 *
 * An unused code stops being stock at its redeem-by deadline even if no
 * worker has touched the row. Redeemed and manually disabled vouchers keep
 * their lifecycle status; this only derives expiry for unused codes.
 */
export function effectiveVoucherStatus(
  status: string,
  expiresAt: Date,
  now: Date = new Date(),
): string {
  return status === "unused" && expiresAt.getTime() <= now.getTime()
    ? "expired"
    : status;
}

/** The maximum number of codes one batch may contain. */
export const MAX_VOUCHER_BATCH = 200;

/**
 * Make a batch of codes, none of which is already in use.
 *
 * The uniqueness is checked against the codes already in the tenant rather
 * than against the whole table, because two operators may legitimately
 * have the same code — a customer redeems against the operator they are
 * paying, and the operator's own list is the one that matters.
 */
export async function makeUniqueCodes(
  existing: Set<string>,
  count: number,
  keyForCode: (code: string) => string = normaliseVoucherCode,
): Promise<string[]> {
  const codes: string[] = [];
  const seen = new Set<string>();

  // A batch of a few hundred has an astronomical chance of colliding, but
  // "astronomical" is not "impossible", and a duplicate code is a support
  // call. So the loop tries again.
  let attempts = 0;
  while (codes.length < count && attempts < count * 20) {
    attempts += 1;
    const code = generateVoucherCode();
    const key = keyForCode(code);
    if (seen.has(key) || existing.has(key)) continue;
    seen.add(key);
    codes.push(code);
  }

  return codes;
}

/** What a voucher is worth and what it grants. */
export interface VoucherTemplate {
  planId: string;
  /** The price the operator charges for the code. */
  priceMinor: bigint;
  currency: string;
  /** The kind of access the code grants. */
  accessType: "hotspot" | "pppoe";
}

/**
 * The plan a voucher grants, checked against the tenant.
 *
 * A voucher for somebody else's plan is not a thing, and a voucher for a
 * plan that has been switched off is a trap for the operator.
 */
export async function resolveVoucherPlan(
  tenantId: string,
  planId: string,
): Promise<{ id: string; name: string; priceMinor: bigint; isActive: boolean; prepaidEnabled: boolean; supportsHotspot: boolean; supportsPppoe: boolean } | null> {
  const plan = await withTenant(tenantId, (tx) =>
    tx.plan.findFirst({
      where: { id: planId, tenantId },
      select: {
        id: true,
        name: true,
        priceMinor: true,
        prepaidPriceMinor: true,
        isActive: true,
        prepaidEnabled: true,
        supportsHotspot: true,
        supportsPppoe: true,
      },
    }),
  );
  if (!plan) return null;
  return {
    ...plan,
    priceMinor: priceForSalesChannel(plan, "prepaid"),
  };
}
