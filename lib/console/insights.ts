/**
 * The six questions the operator console asks on every page load.
 *
 * Each one is answered by a SQL function in migration 0012 rather than by
 * assembling rows in the application. The reasons are the same in every
 * case: the same question is asked on every page load, the answer has one
 * shape every time, and the counting is the part that has to be right.
 *
 * The functions run as the invoking role, so the row-level security
 * policies on the tables underneath still apply. A forgotten tenant filter
 * returns nothing rather than returning another operator's money.
 */

import { withTenant } from "@/lib/db";

/** How loudly a thing is asking for attention. */
export type Severity = "bad" | "warn" | "info";

export interface AttentionItem {
  kind: string;
  label: string;
  severity: Severity;
  itemCount: number;
  amountMinor: bigint;
}

export interface AgeingBucket {
  bucket: string;
  invoiceCount: number;
  amountMinor: bigint;
  oldestDays: number;
}

export interface PlanEconomics {
  planId: string;
  planName: string;
  subscriberCount: number;
  mrrMinor: bigint;
  collectedMinor: bigint;
  arpaMinor: bigint;
  arrearsMinor: bigint;
}

export interface ProvisionState {
  state: string;
  itemCount: number;
  oldestDays: number;
}

export interface ReconcileBucket {
  bucket: string;
  itemCount: number;
  amountMinor: bigint;
}

export interface VoucherBucket {
  bucket: string;
  itemCount: number;
  amountMinor: bigint;
}

// ---------------------------------------------------------------------------
// Human labels
//
// The database returns bucket codes because it is good at counting and bad
// at prose. These tables turn the codes into something an operator reads.
// ---------------------------------------------------------------------------

export const AGEING_LABELS: Record<string, string> = {
  not_due: "Not yet due",
  d1_30: "1 to 30 days late",
  d31_60: "31 to 60 days late",
  d61_90: "61 to 90 days late",
  d90_plus: "Over 90 days late",
};

/**
 * The order the buckets are shown in, oldest last.
 *
 * Not alphabetical: `d1_30` sorts before `d31_60` as a string and the
 * operator would read the wrong column, so the order is stated here.
 */
export const AGEING_ORDER = ["not_due", "d1_30", "d31_60", "d61_90", "d90_plus"];

export const RECONCILE_LABELS: Record<string, string> = {
  settled: "Settled",
  pending: "Awaiting confirmation",
  failed: "Failed",
  event_without_intent: "Callback with no payment",
  intent_without_event: "Payment with no callback",
};

export const PROVISION_LABELS: Record<string, string> = {
  pending: "Waiting to be set up",
  applied: "Set up and working",
  failed: "Setup failed",
  drifted: "Out of step with the platform",
};

export const VOUCHER_LABELS: Record<string, string> = {
  unused: "On the shelf",
  active: "Redeemed",
  expired: "Expired",
  disabled: "Disabled",
};

/**
 * Where to go to fix each kind of trouble.
 *
 * An alert without a next step is a nag. Every row of the attention centre
 * links to the screen where the operator can actually do something about it.
 */
export const ATTENTION_LINKS: Record<string, { href: string; label: string }> = {
  unpaid_overdue: { href: "/dashboard/arrears", label: "Open arrears" },
  payment_failed: { href: "/dashboard/payments", label: "Open payments" },
  provisioning_failed: { href: "/dashboard/provisioning", label: "Open provisioning" },
  provisioning_pending: { href: "/dashboard/provisioning", label: "Open provisioning" },
  trials_ending: { href: "/dashboard/subscriptions", label: "Open subscriptions" },
  unmatched_callbacks: { href: "/dashboard/payments", label: "Reconcile payments" },
  vouchers_expiring: { href: "/dashboard/vouchers", label: "Open vouchers" },
  routers_offline: { href: "/dashboard/sites", label: "Open sites" },
};

const SEVERITY_ORDER: Record<Severity, number> = { bad: 0, warn: 1, info: 2 };

/**
 * Put the worst thing first.
 *
 * Severity decides the order between kinds of trouble; within a kind, the
 * amount decides. A KES 400,000 arrears problem outranks a KES 900 one, but
 * both outrank a trial ending tomorrow.
 */
export function prioritise(items: AttentionItem[]): AttentionItem[] {
  return [...items]
    .filter((item) => item.itemCount > 0)
    .sort((a, b) => {
      const bySeverity =
        SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
      if (bySeverity !== 0) return bySeverity;
      if (a.amountMinor !== b.amountMinor) {
        return a.amountMinor > b.amountMinor ? -1 : 1;
      }
      return a.label.localeCompare(b.label);
    });
}

/** The number the attention badge in the sidebar shows. */
export function attentionCount(items: AttentionItem[]): number {
  return items.reduce((total, item) => total + item.itemCount, 0);
}

// ---------------------------------------------------------------------------
// The queries
// ---------------------------------------------------------------------------

export async function attentionSummary(tenantId: string): Promise<AttentionItem[]> {
  return withTenant(tenantId, async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{
        kind: string;
        label: string;
        severity: Severity;
        item_count: number;
        amount_minor: bigint;
      }>
    >`SELECT * FROM fn_attention_summary(${tenantId}::uuid)`;

    return rows.map((row) => ({
      kind: row.kind,
      label: row.label,
      severity: row.severity,
      itemCount: Number(row.item_count),
      amountMinor: row.amount_minor,
    }));
  });
}

export async function invoiceAgeing(tenantId: string): Promise<AgeingBucket[]> {
  return withTenant(tenantId, async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{
        bucket: string;
        invoice_count: number;
        amount_minor: bigint;
        oldest_days: number;
      }>
    >`SELECT * FROM fn_invoice_ageing(${tenantId}::uuid)`;

    return rows.map((row) => ({
      bucket: row.bucket,
      invoiceCount: Number(row.invoice_count),
      amountMinor: row.amount_minor,
      oldestDays: Number(row.oldest_days),
    }));
  });
}

export async function planEconomics(tenantId: string): Promise<PlanEconomics[]> {
  return withTenant(tenantId, async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{
        plan_id: string;
        plan_name: string;
        subscriber_count: number;
        mrr_minor: bigint;
        collected_minor: bigint;
        arpa_minor: bigint;
        arrears_minor: bigint;
      }>
    >`SELECT * FROM fn_plan_economics(${tenantId}::uuid)`;

    return rows.map((row) => ({
      planId: row.plan_id,
      planName: row.plan_name,
      subscriberCount: Number(row.subscriber_count),
      mrrMinor: row.mrr_minor,
      collectedMinor: row.collected_minor,
      arpaMinor: row.arpa_minor,
      arrearsMinor: row.arrears_minor,
    }));
  });
}

export async function provisioningHealth(tenantId: string): Promise<ProvisionState[]> {
  return withTenant(tenantId, async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{ state: string; item_count: number; oldest_days: number }>
    >`SELECT * FROM fn_provisioning_health(${tenantId}::uuid)`;

    return rows.map((row) => ({
      state: row.state,
      itemCount: Number(row.item_count),
      oldestDays: Number(row.oldest_days),
    }));
  });
}

export async function paymentReconciliation(tenantId: string): Promise<ReconcileBucket[]> {
  return withTenant(tenantId, async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{ bucket: string; item_count: number; amount_minor: bigint }>
    >`SELECT * FROM fn_payment_reconciliation(${tenantId}::uuid)`;

    return rows.map((row) => ({
      bucket: row.bucket,
      itemCount: Number(row.item_count),
      amountMinor: row.amount_minor,
    }));
  });
}

export async function voucherSales(tenantId: string): Promise<VoucherBucket[]> {
  return withTenant(tenantId, async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{ bucket: string; item_count: number; amount_minor: bigint }>
    >`SELECT
        CASE
          WHEN v.status = 'unused' AND v.expires_at <= now() THEN 'expired'
          ELSE v.status::text
        END AS bucket,
        count(*)::int AS item_count,
        coalesce(sum(v.price_minor), 0)::bigint AS amount_minor
      FROM vouchers v
      WHERE v.tenant_id = ${tenantId}::uuid
      GROUP BY 1
      ORDER BY 1`;

    return rows.map((row) => ({
      bucket: row.bucket,
      itemCount: Number(row.item_count),
      amountMinor: row.amount_minor,
    }));
  });
}

// ---------------------------------------------------------------------------
// The rows behind the numbers
//
// The counts above are the summary. These are the individual rows, so an
// operator can go from "KES 400,000 is late" to the invoice it belongs to.
// ---------------------------------------------------------------------------

export interface OverdueInvoice {
  id: string;
  number: string;
  customerName: string;
  accountNumber: string;
  phone: string | null;
  totalMinor: bigint;
  dueAt: Date;
  daysLate: number;
  lastDunning: string | null;
}

/**
 * What is still owed on an invoice.
 *
 * The total less what has been paid, never below zero: a bill that has
 * been overpaid is settled, not a negative debt.
 */
function outstandingMinor(invoice: {
  totalMinor: bigint;
  amountPaidMinor: bigint;
}): bigint {
  const outstanding = invoice.totalMinor - invoice.amountPaidMinor;
  return outstanding > 0n ? outstanding : 0n;
}

export async function overdueInvoices(
  tenantId: string,
  limit = 50,
): Promise<OverdueInvoice[]> {
  return withTenant(tenantId, async (tx) => {
    const invoices = await tx.invoice.findMany({
      where: {
        status: { in: ["open", "overdue"] },
        dueAt: { lt: new Date() },
      },
      include: {
        customer: true,
        dunningActions: {
          orderBy: { sentAt: "desc" },
          take: 1,
        },
      },
      orderBy: { dueAt: "asc" },
      take: limit,
    });

    const now = Date.now();
    return invoices.map((invoice) => ({
      id: invoice.id,
      number: invoice.number,
      customerName: invoice.customer.fullName,
      accountNumber: invoice.customer.accountNumber,
      phone: invoice.customer.phone,
      // What is still owed, not what the bill said when it was issued.
      //
      // A customer who has paid part of a bill owes the rest of it. Showing
      // the full invoice here makes the arrears page ask someone who has
      // already paid to pay again, and it makes the total disagree with the
      // ageing buckets.
      totalMinor: outstandingMinor(invoice),
      dueAt: invoice.dueAt,
      daysLate: Math.floor((now - invoice.dueAt.getTime()) / 86_400_000),
      lastDunning: invoice.dunningActions[0]?.action ?? null,
    }));
  });
}

export interface ProvisioningIssue {
  id: string;
  subscriptionId: string;
  customerName: string;
  accountNumber: string;
  planName: string;
  state: string;
  lastError: string | null;
  attempts: number;
  updatedAt: Date;
}

export async function provisioningIssues(
  tenantId: string,
  limit = 100,
): Promise<ProvisioningIssue[]> {
  return withTenant(tenantId, async (tx) => {
    const provisions = await tx.radiusProvision.findMany({
      where: { state: { not: "applied" } },
      include: {
        subscription: { include: { customer: true, plan: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: limit,
    });

    return provisions.map((provision) => ({
      id: provision.id,
      subscriptionId: provision.subscriptionId,
      customerName: provision.subscription.customer.fullName,
      accountNumber: provision.subscription.customer.accountNumber,
      planName: provision.subscription.plan.name,
      state: provision.state,
      lastError: provision.lastError,
      attempts: provision.attempts,
      updatedAt: provision.updatedAt,
    }));
  });
}
