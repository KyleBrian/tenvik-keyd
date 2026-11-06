/**
 * Resolving the customer behind a C2B payment.
 *
 * THE BUG THIS FIXES
 * ------------------
 * The C2B callback used to look the customer up with:
 *
 *   prisma.customer.findFirst({ where: { accountNumber: reference } })
 *
 * Account numbers are unique PER TENANT, not globally. Two operators using
 * the same account-number series would collide, and the confirmation
 * handler would create the payment against whichever row the database
 * happened to return first — crediting one operator's customer with
 * another operator's money, on a different tenant's ledger.
 *
 * THE FIX
 * -------
 * The callback carries three things that can identify the customer:
 *
 *   BillRefNumber      the account reference the customer typed
 *   MSISDN             the phone number the money came from
 *   BusinessShortCode  the paybill the customer paid into
 *
 * The short code is the strongest signal, because a tenant owns exactly one
 * paybill. When it is present the tenant is known outright, and the lookup
 * is scoped to that tenant. When it is absent, the tenant is not known, so
 * the lookup walks the operators and stops at the single customer whose
 * account reference AND phone both match.
 *
 * Every customer read happens inside withTenant(), so the row-level
 * security policy applies to each one. There is no unscoped cross-tenant
 * read of business data anywhere in this file — the only unscoped read is
 * the operator list itself, and the `tenants` table carries no policy
 * because a tenant is not tenant-scoped.
 *
 * Two matches is a failure, not a coin toss. When two operators use the
 * same account number and the callback carries no short code, the payment
 * is refused for manual reconciliation rather than credited to whichever
 * customer was found first.
 */

import { withTenant } from "@/lib/db";
import { samePhone } from "@/lib/phone";

export interface C2bTenant {
  id: string;
  mpesaShortCode: string | null;
}

export interface C2bCustomerMatch {
  tenantId: string;
  customerId: string;
  accountNumber: string;
  fullName: string;
  phone: string | null;
}

export interface C2bLookup {
  /** The account reference the customer typed. */
  reference: string;
  /** The phone number the money came from, if the callback carried it. */
  msisdn?: string | null;
  /** The paybill the customer paid into, if the callback carried it. */
  shortCode?: string | null;
}

/**
 * The seams, so the rules can be tested without a database.
 */
export interface C2bStore {
  /** Every operator on the platform. */
  listTenants(): Promise<C2bTenant[]>;
  /** Customers on one tenant with this account reference. */
  findByAccountNumber(
    tenantId: string,
    accountNumber: string,
  ): Promise<C2bCustomerMatch[]>;
}

export const prismaC2bStore: C2bStore = {
  async listTenants() {
    const { getPrisma } = await import("@/lib/db");
    const tenants = await getPrisma().tenant.findMany({
      select: { id: true, mpesaShortCode: true },
    });
    return tenants.map((t) => ({
      id: t.id,
      mpesaShortCode: t.mpesaShortCode,
    }));
  },

  async findByAccountNumber(tenantId, accountNumber) {
    return withTenant(tenantId, async (tx) => {
      const customers = await tx.customer.findMany({
        where: { tenantId, accountNumber },
        select: {
          id: true,
          tenantId: true,
          accountNumber: true,
          fullName: true,
          phone: true,
        },
      });
      return customers.map((c) => ({
        tenantId: c.tenantId,
        customerId: c.id,
        accountNumber: c.accountNumber,
        fullName: c.fullName,
        phone: c.phone,
      }));
    });
  },
};

/**
 * Is this a masked MSISDN?
 *
 * Safaricom masks the sending number in paybill callbacks. A number that
 * arrives as "2547**###123" identifies the handset only partly, and it is
 * NOT the number the customer typed into the paybill.
 *
 * It used to be the exact number, and the lookup below leaned on it: a
 * callback with no short code had to match the account reference AND the
 * phone. With the number masked, that comparison can never succeed, and
 * every paybill payment from a masked callback was refused and pushed into
 * manual reconciliation — money that had arrived, treated as money that
 * had not.
 *
 * So a masked number is treated as no number at all, and the lookup falls
 * back to the account reference on its own.
 */
export function isMaskedMsisdn(value: string | null | undefined): boolean {
  if (!value) return false;
  return /[*#]/.test(value);
}

/**
 * Find the customer a C2B payment belongs to.
 *
 * Returns null when there is no match, and null when the match is
 * ambiguous. The caller cannot tell the two apart, and does not need to —
 * both are a payment that needs a human.
 */
export async function resolveC2bCustomer(
  lookup: C2bLookup,
  store: C2bStore = prismaC2bStore,
): Promise<C2bCustomerMatch | null> {
  const reference = lookup.reference.trim();
  if (!reference) return null;

  const tenants = await store.listTenants();

  // The short code, when the callback carries one, names the operator
  // outright. Every other operator is skipped without a query.
  const shortCode = lookup.shortCode?.trim();
  const candidates = shortCode
    ? tenants.filter(
        (t) =>
          t.mpesaShortCode &&
          t.mpesaShortCode.trim() === shortCode,
      )
    : tenants;

  // A masked number is not a number. Using it as a filter would refuse
  // every payment that arrives with one.
  const msisdn = lookup.msisdn ?? null;
  const usableMsisdn = isMaskedMsisdn(msisdn) ? null : msisdn;

  const matches: C2bCustomerMatch[] = [];

  for (const tenant of candidates) {
    const found = await store.findByAccountNumber(tenant.id, reference);
    for (const customer of found) {
      // The short code already told us the operator, so a customer paying
      // from a different handset is still that customer's payment. The
      // same goes for a masked number: it cannot contradict anything.
      if (!shortCode && usableMsisdn) {
        if (!customer.phone) continue;
        if (!samePhone(customer.phone, usableMsisdn)) continue;
      }
      matches.push(customer);
    }
  }

  // Zero matches, or more than one, both mean "a human needs to look at
  // this". Picking the first one is how money ends up on the wrong ledger.
  if (matches.length !== 1) return null;
  return matches[0]!;
}

/**
 * Read the paybill out of a C2B callback.
 *
 * Safaricom's payload carries the short code under different names
 * depending on the variant, and older integrations omit it entirely. Every
 * known spelling is checked; a callback with none of them simply falls back
 * to matching on the account reference and phone.
 */
export function readShortCode(body: {
  BusinessShortCode?: unknown;
  OrgAccountCode?: unknown;
  ShortCode?: unknown;
  ServiceName?: unknown;
}): string | null {
  const candidates = [
    body.BusinessShortCode,
    body.OrgAccountCode,
    body.ShortCode,
    body.ServiceName,
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const trimmed = candidate.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

/**
 * Whole shillings to minor units.
 *
 * The amount arrives as a decimal string and the platform's money is BigInt
 * minor units, so the conversion goes through the string. Going through a
 * number would round, and a payment that is a cent short is a payment the
 * ledger cannot balance.
 */
export function parseAmountMinor(amount: string | number | undefined): bigint {
  if (typeof amount === "number") {
    if (!Number.isFinite(amount)) return 0n;
    return BigInt(Math.round(amount * 100));
  }
  if (typeof amount !== "string") return 0n;

  const match = /^\s*(\d+)(?:\.(\d{1,2}))?\s*$/.exec(amount);
  if (!match) return 0n;
  const whole = BigInt(match[1]!);
  const cents = BigInt((match[2] ?? "0").padEnd(2, "0").slice(0, 2));
  return whole * 100n + cents;
}
