/**
 * The portal's reads.
 *
 * Everything the customer sees comes through here, and every function here
 * takes a customer id. That is the whole IDOR defence: a page never receives
 * a customer id from a URL, a query string or a form, it reads the one from
 * the session, and the queries below are scoped by it.
 *
 * A page that wanted to show somebody else's invoice would have to pass a
 * different customer id into one of these functions. The Prisma store
 * appends that id to every query, so the database returns the other
 * customer's rows for nobody. The tenant is scoped too, so a customer id
 * belonging to another operator's tenant cannot resolve either.
 */

import { withTenant } from "@/lib/db";
import { effectiveVoucherStatus } from "@/lib/billing/vouchers";
import { samePhone } from "./otp";

export interface PortalCustomer {
  id: string;
  accountNumber: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  status: string;
}

export interface PortalInvoice {
  id: string;
  number: string;
  status: string;
  issuedAt: Date;
  dueAt: Date;
  subtotalMinor: bigint;
  vatMinor: bigint;
  totalMinor: bigint;
  amountPaidMinor: bigint;
  currency: string;
}

export interface PortalPlan {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  priceMinor: bigint;
  downloadKbps: number;
  uploadKbps: number;
  dataCapBytes: bigint;
}

export interface PortalSubscription {
  id: string;
  accessType: string;
  status: string;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  isTrial: boolean;
  trialEndsAt: Date | null;
  autoRenew: boolean;
  plan: PortalPlan;
  /**
   * The location the service is delivered from.
   *
   * The customer is told which town their connection comes from, because
   * "my internet is down" becomes "the Westlands router is down" once
   * both parties know it is the same place. The customer's own
   * address on their account record is not used for this — that is a
   * thing they typed, and it is not what the platform provisions.
   */
  siteName: string | null;
  siteCode: string | null;
}

export interface PortalUsage {
  subscriptionId: string;
  periodStart: Date;
  periodEnd: Date;
  inputOctets: bigint;
  outputOctets: bigint;
  sessionSeconds: number;
  estimated: boolean;
}

export interface PortalPayment {
  id: string;
  amountMinor: bigint;
  status: string;
  createdAt: Date;
  settledAt: Date | null;
  mpesaReceiptNumber: string | null;
}

export interface PortalVoucher {
  id: string;
  status: string;
  priceMinor: bigint;
  currency: string;
  usedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
  plan: { name: string; validityDays: number; maxDevices: number };
  devices: Array<{ id: string; macAddress: string; name: string | null }>;
}

/**
 * Where the portal's data comes from.
 *
 * The seam exists so the scoping rules can be tested without a database.
 */
export interface PortalStore {
  getCustomer(tenantId: string, customerId: string): Promise<PortalCustomer | null>;
  listInvoices(tenantId: string, customerId: string): Promise<PortalInvoice[]>;
  listSubscriptions(
    tenantId: string,
    customerId: string,
  ): Promise<PortalSubscription[]>;
  listUsage(tenantId: string, customerId: string): Promise<PortalUsage[]>;
  listPayments(tenantId: string, customerId: string): Promise<PortalPayment[]>;
  listVouchers(tenantId: string, customerId: string): Promise<PortalVoucher[]>;
  /** Customers on this tenant with this account number. */
  findByAccountNumber(
    tenantId: string,
    accountNumber: string,
  ): Promise<PortalCustomer[]>;
}

/** The store the application uses. */
export const prismaPortalStore: PortalStore = {
  async getCustomer(tenantId, customerId) {
    return withTenant(tenantId, async (tx) =>
      tx.customer.findFirst({
        where: { tenantId, id: customerId },
        select: {
          id: true,
          accountNumber: true,
          fullName: true,
          phone: true,
          email: true,
          status: true,
        },
      }),
    );
  },

  async listInvoices(tenantId, customerId) {
    return withTenant(tenantId, async (tx) =>
      tx.invoice.findMany({
        where: { tenantId, customerId },
        orderBy: { issuedAt: "desc" },
        select: {
          id: true,
          number: true,
          status: true,
          issuedAt: true,
          dueAt: true,
          subtotalMinor: true,
          vatMinor: true,
          totalMinor: true,
          amountPaidMinor: true,
          currency: true,
        },
      }),
    );
  },

  async listSubscriptions(tenantId, customerId) {
    const rows = await withTenant(tenantId, async (tx) =>
      tx.subscription.findMany({
        where: { tenantId, customerId },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          accessType: true,
          status: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          isTrial: true,
          trialEndsAt: true,
          autoRenew: true,
          site: { select: { name: true, code: true } },
          plan: {
            select: {
              id: true,
              name: true,
              slug: true,
              description: true,
              priceMinor: true,
              downloadKbps: true,
              uploadKbps: true,
              dataCapBytes: true,
            },
          },
        },
      }),
    );

    // The site is flattened, so the portal's own shape stays flat and
    // the page does not have to reach through a relation for a name.
    return rows.map((row) => ({
      ...row,
      siteName: row.site?.name ?? null,
      siteCode: row.site?.code ?? null,
    }));
  },

  async listUsage(tenantId, customerId) {
    return withTenant(tenantId, async (tx) => {
      const subs = await tx.subscription.findMany({
        where: { tenantId, customerId },
        select: { id: true },
      });
      const ids = subs.map((s) => s.id);
      if (ids.length === 0) return [];

      return tx.usageRollup.findMany({
        where: { tenantId, subscriptionId: { in: ids } },
        orderBy: { periodStart: "desc" },
        select: {
          subscriptionId: true,
          periodStart: true,
          periodEnd: true,
          inputOctets: true,
          outputOctets: true,
          sessionSeconds: true,
          estimated: true,
        },
      });
    });
  },

  async listPayments(tenantId, customerId) {
    return withTenant(tenantId, async (tx) =>
      tx.paymentIntent.findMany({
        where: { tenantId, customerId },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          amountMinor: true,
          status: true,
          createdAt: true,
          settledAt: true,
          mpesaReceiptNumber: true,
        },
      }),
    );
  },

  async listVouchers(tenantId, customerId) {
    const rows = await withTenant(tenantId, (tx) =>
      tx.voucher.findMany({
        where: { tenantId, usedById: customerId },
        orderBy: [{ usedAt: "desc" }, { createdAt: "desc" }],
        select: {
          id: true,
          status: true,
          priceMinor: true,
          currency: true,
          usedAt: true,
          expiresAt: true,
          createdAt: true,
          plan: { select: { name: true, validityDays: true, maxDevices: true } },
          devices: {
            orderBy: { createdAt: "asc" },
            select: { id: true, macAddress: true, name: true },
          },
        },
      }),
    );
    const now = new Date();
    return rows.map((voucher) => ({
      ...voucher,
      status: effectiveVoucherStatus(voucher.status, voucher.expiresAt, now),
    }));
  },

  async findByAccountNumber(tenantId, accountNumber) {
    return withTenant(tenantId, async (tx) =>
      tx.customer.findMany({
        where: { tenantId, accountNumber },
        select: {
          id: true,
          accountNumber: true,
          fullName: true,
          phone: true,
          email: true,
          status: true,
        },
      }),
    );
  },
};

// ---------------------------------------------------------------------------
// Balances
// ---------------------------------------------------------------------------

export interface PortalBalance {
  /** What the customer still owes. */
  dueMinor: bigint;
  /** Money on the account, when they have overpaid. */
  creditMinor: bigint;
  /** What has been paid and settled. */
  paidMinor: bigint;
}

/** Invoice statuses whose original value belongs in the account balance.
 * Paid invoices stay in this sum: their settlement is subtracted below.
 * Excluding them here and subtracting the payment again creates false credit.
 */
const BALANCE_STATUSES = new Set(["open", "overdue", "paid"]);

/** Payment statuses that count as money received. */
const SETTLED_STATUSES = new Set(["completed", "settled", "paid", "success"]);

/**
 * What the customer owes.
 *
 * Unpaid invoices less settled payments. The result is split into what is
 * owed and what is on credit, because the portal shows the two differently:
 * one is a bill, the other is a reassurance.
 */
export function computeBalance(
  invoices: readonly PortalInvoice[],
  payments: readonly PortalPayment[],
): PortalBalance {
  const billed = invoices
    .filter((invoice) => BALANCE_STATUSES.has(invoice.status))
    .reduce((sum, invoice) => sum + invoice.totalMinor, 0n);

  const paid = payments
    .filter((p) => SETTLED_STATUSES.has(p.status))
    .reduce((sum, p) => sum + p.amountMinor, 0n);

  if (paid >= billed) {
    return { dueMinor: 0n, creditMinor: paid - billed, paidMinor: paid };
  }
  return { dueMinor: billed - paid, creditMinor: 0n, paidMinor: paid };
}

// ---------------------------------------------------------------------------
// Sign-in lookup
// ---------------------------------------------------------------------------

/**
 * Find the customer an account number and phone number belong to.
 *
 * This identifies WHO to send a PIN to. It returns nothing about the
 * account beyond the fact that a match was found — no balance, no invoice,
 * no name — because the PIN has not been verified yet.
 *
 * The phone is compared after normalisation, so a customer who types
 * 0712345001 finds the same account as one who types 254712345001.
 */
export async function findCustomerForSignIn(params: {
  tenantId: string;
  accountNumber: string;
  phone: string;
  store?: PortalStore;
}): Promise<PortalCustomer | null> {
  const store = params.store ?? prismaPortalStore;

  const candidates = await store.findByAccountNumber(
    params.tenantId,
    params.accountNumber.trim().toUpperCase(),
  );

  for (const candidate of candidates) {
    if (!candidate.phone) continue;
    if (samePhone(candidate.phone, params.phone)) return candidate;
  }
  return null;
}

// ---------------------------------------------------------------------------
// The overview
// ---------------------------------------------------------------------------

export interface PortalOverview {
  customer: PortalCustomer;
  balance: PortalBalance;
  invoices: PortalInvoice[];
  subscriptions: PortalSubscription[];
  usage: PortalUsage[];
  payments: PortalPayment[];
  vouchers: PortalVoucher[];
}

/**
 * Everything the portal shows, for one customer, scoped to one tenant.
 */
export async function loadPortalOverview(params: {
  tenantId: string;
  customerId: string;
  store?: PortalStore;
}): Promise<PortalOverview | null> {
  const store = params.store ?? prismaPortalStore;
  const { tenantId, customerId } = params;

  const customer = await store.getCustomer(tenantId, customerId);
  if (!customer) return null;

  const [invoices, subscriptions, usage, payments, vouchers] = await Promise.all([
    store.listInvoices(tenantId, customerId),
    store.listSubscriptions(tenantId, customerId),
    store.listUsage(tenantId, customerId),
    store.listPayments(tenantId, customerId),
    store.listVouchers(tenantId, customerId),
  ]);

  return {
    customer,
    balance: computeBalance(invoices, payments),
    invoices,
    subscriptions,
    usage,
    payments,
    vouchers,
  };
}

/** The bytes used in a period, from the rollups. */
export function usageBytes(usage: readonly PortalUsage[]): {
  inputOctets: bigint;
  outputOctets: bigint;
  totalOctets: bigint;
} {
  const input = usage.reduce((sum, u) => sum + u.inputOctets, 0n);
  const output = usage.reduce((sum, u) => sum + u.outputOctets, 0n);
  return { inputOctets: input, outputOctets: output, totalOctets: input + output };
}

/**
 * A readable size for a byte count.
 *
 * The fraction is computed in integers. A byte count does not fit in a
 * double once it gets large, and a figure that reads "8.0 GB" when the real
 * answer is "8.4 GB" is the kind of small lie that turns into a support
 * ticket.
 */
export function formatBytes(bytes: bigint): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  const negative = bytes < 0n;
  const absolute = negative ? -bytes : bytes;

  let unit = 0;
  let divisor = 1n;
  while (absolute >= divisor * 1024n && unit < units.length - 1) {
    divisor *= 1024n;
    unit += 1;
  }

  if (unit === 0) return `${negative ? "-" : ""}${absolute} ${units[0]}`;

  // One decimal place, rounded down in integer arithmetic.
  const tenths = (absolute * 10n) / divisor;
  const whole = tenths / 10n;
  const fraction = tenths % 10n;

  return `${negative ? "-" : ""}${whole}.${fraction} ${units[unit]}`;
}
