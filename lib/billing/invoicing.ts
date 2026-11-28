/**
 * Invoicing.
 *
 * An invoice is the document the ledger posts against, so it carries the line
 * breakdown rather than only a total. A total without lines cannot be
 * reconciled, and a reconciliation that has to be done by hand is a
 * reconciliation that is not done.
 *
 * The drafting is pure and separated from the writing on purpose:
 *
 *   - `planInvoices` decides what would be invoiced and returns drafts. It
 *     takes the subscriptions, the invoices that already exist and the
 *     references that are already posted, and it never touches the database.
 *     The policy — which subscriptions are billable, how a part-period is
 *     prorated, whether a period has already been billed — is therefore
 *     testable without a database, a payment provider or a network.
 *   - `generateInvoices` loads the data, calls `planInvoices`, and writes
 *     the drafts: the invoice row and the revenue recognition entry, in one
 *     transaction.
 *
 * Money is BigInt minor units throughout. The JSON column on the invoice
 * holds decimal strings, because JSON has no BigInt and a float would lose
 * cents.
 */

import type { Prisma } from "@prisma/client";
import { addUnit } from "@/lib/billing/proration";
import { withTenant, type TenantClient } from "@/lib/db";
import { emitEventInTx } from "@/lib/webhooks";
import {
  buildInvoiceIssuedEntry,
  buildServiceDeliveryEntry,
  type LedgerEntryDraft,
} from "@/lib/ledger/ledger";
import {
  CHART_CODES,
  postLedgerEntry,
  resolveAccounts,
} from "@/lib/ledger/posting";
import { applyCreditToInvoices } from "@/lib/billing/allocation";

// ---------------------------------------------------------------------------
// Invoice numbers
// ---------------------------------------------------------------------------

export const INVOICE_PREFIX = "INV";
export const INVOICE_NUMBER_WIDTH = 6;

/** `INV-000123`. Fixed width, so the numbers sort lexicographically. */
export function formatInvoiceNumber(
  sequence: number,
  prefix: string = INVOICE_PREFIX,
): string {
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new Error(
      `Invoice sequence must be a positive integer, got ${sequence}`,
    );
  }
  return `${prefix}-${String(sequence).padStart(INVOICE_NUMBER_WIDTH, "0")}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The next free invoice number for a tenant.
 *
 * Sequential per tenant and unique: the sequence continues from the highest
 * number already issued, so a deleted or voided invoice does not hand the
 * same number out twice. Numbers that do not follow the pattern are ignored
 * rather than guessed at.
 */
export function nextInvoiceNumber(
  existing: readonly string[],
  prefix: string = INVOICE_PREFIX,
): string {
  const pattern = new RegExp(`^${escapeRegExp(prefix)}-(\\d+)$`, "i");

  let highest = 0;
  for (const number of existing) {
    if (typeof number !== "string") continue;
    const match = pattern.exec(number.trim());
    if (!match) continue;
    const sequence = Number.parseInt(match[1]!, 10);
    if (Number.isFinite(sequence) && sequence > highest) highest = sequence;
  }

  return formatInvoiceNumber(highest + 1, prefix);
}

// ---------------------------------------------------------------------------
// The billing period
// ---------------------------------------------------------------------------

/**
 * The key that identifies one billed period.
 *
 * It is used twice: as the journal entry reference (so the revenue can only
 * be recognised once) and inside the invoice lines (so an invoice can be
 * found again when the run is repeated).
 */
export function invoicePeriodKey(
  subscriptionId: string,
  periodStart: Date,
): string {
  return `service:${subscriptionId}:${periodStart.toISOString()}`;
}

/** Midnight UTC on the day of `date`. */
function startOfDayUtc(date: Date): Date {
  return new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
    ),
  );
}

/** Integer division with half-up rounding. Never a float. */
function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new Error("Cannot divide by a non-positive denominator");
  }
  const negative = numerator < 0n;
  const abs = negative ? -numerator : numerator;
  const rounded = (abs * 2n + denominator) / (denominator * 2n);
  return negative ? -rounded : rounded;
}

export interface PeriodProration {
  /** What is actually charged for the delivered part of the period. */
  amountMinor: bigint;
  /** The part of the period the customer was actually served for. */
  deliveredFrom: Date;
  deliveredTo: Date;
  deliveredMs: number;
  periodMs: number;
  /** 0..1 — the fraction of the period that was delivered. */
  ratio: number;
}

/**
 * Charge for the part of the period that was actually delivered.
 *
 * A subscription that started in the middle of its period is not charged for
 * the whole period: the customer was only served for part of it, so only that
 * part is billed. The arithmetic is integer-only — the ratio is a number for
 * display, the amount is BigInt minor units.
 */
export function proratePeriod(input: {
  priceMinor: bigint;
  periodStart: Date;
  periodEnd: Date;
  /** When the service actually began. Defaults to the period start. */
  serviceStart?: Date | null;
  /** When the service actually ends. Defaults to the period end. */
  serviceEnd?: Date | null;
}): PeriodProration {
  const periodMs = input.periodEnd.getTime() - input.periodStart.getTime();
  if (periodMs <= 0) {
    throw new Error(
      `Billing period must be positive, got ${periodMs}ms ` +
        `(${input.periodStart.toISOString()} to ${input.periodEnd.toISOString()})`,
    );
  }

  const deliveredFrom = new Date(
    Math.max(
      input.periodStart.getTime(),
      (input.serviceStart ?? input.periodStart).getTime(),
    ),
  );
  const deliveredTo = new Date(
    Math.min(
      input.periodEnd.getTime(),
      (input.serviceEnd ?? input.periodEnd).getTime(),
    ),
  );

  const deliveredMs = Math.max(0, deliveredTo.getTime() - deliveredFrom.getTime());
  const ratio = deliveredMs / periodMs;

  return {
    amountMinor: roundHalfUp(
      input.priceMinor * BigInt(deliveredMs),
      BigInt(periodMs),
    ),
    deliveredFrom,
    deliveredTo,
    deliveredMs,
    periodMs,
    ratio,
  };
}

// ---------------------------------------------------------------------------
// The revenue recognition entry
// ---------------------------------------------------------------------------

export interface RevenueAccounts {
  /**
   * What customers owe.
   *
   * The invoice's entry debits this, which is what makes the account mean
   * what its name says. Before, nothing debited it: payments credited it
   * and nothing else touched it, so it carried a permanent credit balance
   * that said the customers owed the operator nothing.
   */
  accountsReceivable: string;
  deferredRevenue: string;
  subscriptionRevenue: string;
  /** Only needed when VAT is charged. */
  vatOutput?: string | null;
}

/**
 * Recognise the service an invoice was for.
 *
 * This is the second of the two entries an invoice posts:
 *
 *   1. `buildInvoiceIssuedEntry` — the customer now owes us the money, and
 *      the tax is recognised. Debit receivable, credit deferred revenue and
 *      output VAT.
 *   2. this one — the service behind the invoice has been delivered, so
 *      the deferred part becomes revenue. Debit deferred revenue, credit
 *      subscription revenue.
 *
 * There is no VAT line here. The tax point is the invoice, so the tax was
 * recognised when the invoice was raised, and it is not revenue.
 *
 * Together the two entries net deferred revenue back to zero — which is
 * what a platform that recognises revenue when it bills should show. If the
 * platform ever bills a period BEFORE it is delivered, the second entry
 * moves to the end of the period and deferred revenue becomes the
 * unearned balance it is meant to be. Nothing else has to change when that
 * happens.
 */
export function buildServiceRecognitionEntry(params: {
  tenantId: string;
  entryDate: Date;
  subscriptionId: string;
  customerId: string;
  subtotalMinor: bigint;
  accounts: RevenueAccounts;
  reference?: string | null;
  memo?: string;
}): LedgerEntryDraft {
  const entry = buildServiceDeliveryEntry({
    tenantId: params.tenantId,
    entryDate: params.entryDate,
    subscriptionId: params.subscriptionId,
    customerId: params.customerId,
    amountMinor: params.subtotalMinor,
    accounts: {
      deferredRevenue: params.accounts.deferredRevenue,
      subscriptionRevenue: params.accounts.subscriptionRevenue,
    },
  });

  return {
    ...entry,
    memo: params.memo ?? entry.memo,
    reference: params.reference ?? null,
  };
}

/**
 * The entry that raises the invoice.
 *
 * Debit accounts receivable with the whole of the invoice, credit deferred
 * revenue with the net and output VAT with the tax. It balances, and the
 * balance is checked before the entry is handed back.
 */
export function buildInvoiceRaisedEntry(params: {
  tenantId: string;
  entryDate: Date;
  subscriptionId: string;
  customerId: string;
  subtotalMinor: bigint;
  vatMinor?: bigint;
  accounts: RevenueAccounts;
  reference?: string | null;
  memo?: string;
}): LedgerEntryDraft {
  return buildInvoiceIssuedEntry({
    tenantId: params.tenantId,
    entryDate: params.entryDate,
    subscriptionId: params.subscriptionId,
    customerId: params.customerId,
    subtotalMinor: params.subtotalMinor,
    vatMinor: params.vatMinor ?? 0n,
    accounts: {
      accountsReceivable: params.accounts.accountsReceivable,
      deferredRevenue: params.accounts.deferredRevenue,
      vatOutput: params.accounts.vatOutput ?? null,
    },
    reference: params.reference ?? null,
    memo: params.memo,
  });
}

// ---------------------------------------------------------------------------
// The invoice lines
// ---------------------------------------------------------------------------

/**
 * One line of an invoice, as stored in the JSON column.
 *
 * Money is a decimal string: JSON has no BigInt, and a number would turn
 * minor units into a float that cannot be trusted with money.
 */
export interface InvoiceLineJson {
  description: string;
  quantity: number;
  unitPriceMinor: string;
  amountMinor: string;
  periodStart: string;
  periodEnd: string;
  /** The idempotency key for this period. */
  periodKey: string;
  planId: string;
  subscriptionId: string;
}

/** The period keys already present in a stored invoice. */
export function extractPeriodKeys(lines: unknown): string[] {
  if (!Array.isArray(lines)) return [];

  const keys: string[] = [];
  for (const line of lines) {
    if (line && typeof line === "object") {
      const key = (line as { periodKey?: unknown }).periodKey;
      if (typeof key === "string" && key.length > 0) keys.push(key);
    }
  }
  return keys;
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

export interface SubscriptionForInvoicing {
  id: string;
  customerId: string;
  planId: string;
  planName: string;
  priceMinor: bigint;
  status: string;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  /** The day the billing cycle is anchored to — when the service began. */
  cycleAnchor: Date;
  currency?: string;
}

export interface ExistingInvoice {
  id: string;
  subscriptionId: string | null;
  number: string;
  lines: unknown;
}

export interface InvoiceDraft {
  subscriptionId: string;
  customerId: string;
  number: string;
  periodKey: string;
  periodStart: Date;
  periodEnd: Date;
  deliveredFrom: Date;
  deliveredTo: Date;
  issuedAt: Date;
  dueAt: Date;
  subtotalMinor: bigint;
  vatMinor: bigint;
  totalMinor: bigint;
  currency: string;
  lines: InvoiceLineJson[];
  /**
   * The first of the two entries this invoice posts: the receivable.
   *
   * Debit accounts receivable with the whole invoice, credit deferred
   * revenue with the net and output VAT with the tax.
   */
  invoiceEntry: LedgerEntryDraft;
  /**
   * The second: the service behind the invoice is delivered, so the
   * deferred part becomes revenue.
   */
  serviceEntry: LedgerEntryDraft;
}

export interface PlanInvoicesInput {
  tenantId: string;
  /** The start of the window being invoiced. */
  periodStart: Date;
  /** The end of the window being invoiced. */
  periodEnd: Date;
  subscriptions: SubscriptionForInvoicing[];
  /** Invoices already issued for the tenant. */
  existingInvoices?: ExistingInvoice[];
  /** Journal entry references already posted (the revenue already recognised). */
  postedReferences?: string[];
  /** Every invoice number already used by the tenant. */
  existingNumbers?: string[];
  accounts: RevenueAccounts;
  /** The date the revenue is recognised. Defaults to the period end. */
  entryDate?: Date;
  /** The date the invoice is issued. Defaults to the entry date. */
  issuedAt?: Date;
  /** Days until the invoice is due. Defaults to 7. */
  dueDays?: number;
  /** VAT as a fraction: 0.16 is 16%. Defaults to 0 — the schema has no tax
   *  configuration, so a rate has to be supplied deliberately. */
  vatRate?: number;
  prefix?: string;
  /** The statuses that are billed. Defaults to active and grace. */
  billableStatuses?: string[];
}

export interface PlanInvoicesResult {
  drafts: InvoiceDraft[];
  skipped: Array<{ subscriptionId: string; reason: string }>;
}

const DEFAULT_BILLABLE_STATUSES = ["active", "grace"];

/**
 * Decide what to invoice.
 *
 * A subscription is invoiced when all of the following hold:
 *
 *   - its status is billable (a suspended or expired subscription is not
 *     being served, so there is nothing to bill for);
 *   - its current period starts inside the window being invoiced;
 *   - the period has not already been invoiced, and the revenue for it has
 *     not already been recognised.
 *
 * The two "already" checks are what make the run idempotent. The invoice
 * check is by period key, so it survives a run that is repeated with a
 * different invoice set; the ledger check is by reference, so the money
 * cannot be recognised twice even if the invoice row is lost.
 */
export function planInvoices(input: PlanInvoicesInput): PlanInvoicesResult {
  const billable = input.billableStatuses ?? DEFAULT_BILLABLE_STATUSES;
  const posted = new Set(input.postedReferences ?? []);
  const billed = new Set<string>();
  for (const invoice of input.existingInvoices ?? []) {
    for (const key of extractPeriodKeys(invoice.lines)) billed.add(key);
  }

  const entryDate = input.entryDate ?? input.periodEnd;
  const issuedAt = input.issuedAt ?? entryDate;
  const dueDays = input.dueDays ?? 7;
  const dueAt = new Date(issuedAt.getTime() + dueDays * 24 * 60 * 60 * 1000);
  const prefix = input.prefix ?? INVOICE_PREFIX;
  const vatBps = Math.round((input.vatRate ?? 0) * 10000);

  const drafts: InvoiceDraft[] = [];
  const skipped: Array<{ subscriptionId: string; reason: string }> = [];

  const numbers = [...(input.existingNumbers ?? [])];

  for (const subscription of input.subscriptions) {
    if (!billable.includes(subscription.status)) {
      skipped.push({
        subscriptionId: subscription.id,
        reason: `status "${subscription.status}" is not billable`,
      });
      continue;
    }

    const startsInWindow =
      subscription.currentPeriodStart.getTime() >= input.periodStart.getTime() &&
      subscription.currentPeriodStart.getTime() < input.periodEnd.getTime();

    if (!startsInWindow) {
      skipped.push({
        subscriptionId: subscription.id,
        reason: "the billing period does not start in this window",
      });
      continue;
    }

    const periodKey = invoicePeriodKey(
      subscription.id,
      subscription.currentPeriodStart,
    );

    if (posted.has(periodKey)) {
      skipped.push({
        subscriptionId: subscription.id,
        reason: "the revenue for this period has already been recognised",
      });
      continue;
    }

    if (billed.has(periodKey)) {
      skipped.push({
        subscriptionId: subscription.id,
        reason: "this period has already been invoiced",
      });
      continue;
    }

    if (subscription.priceMinor <= 0n) {
      skipped.push({
        subscriptionId: subscription.id,
        reason: "the plan has no charge, so there is nothing to invoice",
      });
      continue;
    }

    const proration = proratePeriod({
      priceMinor: subscription.priceMinor,
      periodStart: subscription.currentPeriodStart,
      periodEnd: subscription.currentPeriodEnd,
      // The service began on the day the cycle is anchored to. A subscription
      // that joined in the middle of its period is only billed for the part
      // that was actually delivered.
      serviceStart: startOfDayUtc(subscription.cycleAnchor),
    });

    if (proration.amountMinor <= 0n) {
      skipped.push({
        subscriptionId: subscription.id,
        reason: "no service was delivered in this period",
      });
      continue;
    }
    const subtotalMinor = proration.amountMinor;
    const vatMinor =
      vatBps > 0 ? roundHalfUp(subtotalMinor * BigInt(vatBps), 10000n) : 0n;

    const number = nextInvoiceNumber(numbers, prefix);
    numbers.push(number);

    const lines: InvoiceLineJson[] = [
      {
        description: `${subscription.planName} — ${proration.deliveredFrom
          .toISOString()
          .slice(0, 10)} to ${proration.deliveredTo.toISOString().slice(0, 10)}`,
        quantity: 1,
        unitPriceMinor: subtotalMinor.toString(),
        amountMinor: subtotalMinor.toString(),
        periodStart: subscription.currentPeriodStart.toISOString(),
        periodEnd: subscription.currentPeriodEnd.toISOString(),
        periodKey,
        planId: subscription.planId,
        subscriptionId: subscription.id,
      },
    ];

    // Two entries, and they say two different things.
    //
    // The first says the customer owes us the money. The second says the
    // service behind the invoice has been delivered. They carry different
    // references, because they are different facts and each has to be
    // idempotent on its own.
    const invoiceEntry = buildInvoiceRaisedEntry({
      tenantId: input.tenantId,
      entryDate,
      subscriptionId: subscription.id,
      customerId: subscription.customerId,
      subtotalMinor,
      vatMinor,
      accounts: input.accounts,
      reference: `invoice:${periodKey}`,
    });

    const serviceEntry = buildServiceRecognitionEntry({
      tenantId: input.tenantId,
      entryDate,
      subscriptionId: subscription.id,
      customerId: subscription.customerId,
      subtotalMinor,
      accounts: input.accounts,
      reference: periodKey,
    });

    drafts.push({
      subscriptionId: subscription.id,
      customerId: subscription.customerId,
      number,
      periodKey,
      periodStart: subscription.currentPeriodStart,
      periodEnd: subscription.currentPeriodEnd,
      deliveredFrom: proration.deliveredFrom,
      deliveredTo: proration.deliveredTo,
      issuedAt,
      dueAt,
      subtotalMinor,
      vatMinor,
      totalMinor: subtotalMinor + vatMinor,
      currency: subscription.currency ?? "KES",
      lines,
      invoiceEntry,
      serviceEntry,
    });
  }

  return { drafts, skipped };
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

export interface GenerateInvoicesOptions {
  /** The end of the window. Defaults to one month after the start. */
  periodEnd?: Date;
  dueDays?: number;
  /**
   * VAT as a fraction: 0.16 is 16%.
   *
   * Defaults to DEFAULT_VAT_RATE from the environment, and to zero when
   * that is unset too. A rate of zero means no VAT line at all, which is
   * right for a tax-exempt operator and wrong for everyone else — so the
   * default is configured, not assumed.
   */
  vatRate?: number;
  /**
   * Advance the subscription to its next cycle after it has been invoiced.
   *
   * Off by default: advancing the billing cycle is the renewal flow's job,
   * and an invoicing run that moves the cycle behind the renewal flow's back
   * bills the wrong period twice. Turn it on for a self-contained recurring
   * run — the invoice covers the period that starts in the window, and the
   * subscription moves on to the next one.
   */
  rollPeriod?: boolean;
  prefix?: string;
}

export interface GeneratedInvoice {
  id: string;
  number: string;
  subscriptionId: string;
  totalMinor: bigint;
}

export interface GenerateInvoicesResult {
  periodStart: Date;
  periodEnd: Date;
  invoices: GeneratedInvoice[];
  skipped: Array<{ subscriptionId: string; reason: string }>;
}

/** How many times a unique-violation race is retried. */
const MAX_ATTEMPTS = 5;

function isUniqueViolation(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "P2002";
}

/**
 * Issue the invoices for a period.
 *
 * One invoice per active subscription whose period starts in the window, with
 * the line breakdown in the JSON column and the revenue recognition posted to
 * the ledger in the same transaction. Running it twice for the same period
 * bills once: the second run finds the period keys already invoiced and
 * writes nothing.
 *
 * The invoice number is allocated from the highest number already issued, and
 * the schema enforces `@@unique([tenantId, number])`. Two runs that race
 * therefore collide on the number, the losing transaction rolls back, and the
 * whole run is retried against the committed state. A per-tenant advisory
 * lock makes that race very unlikely in the first place.
 */
/**
 * The VAT rate to invoice at when the caller does not say.
 *
 * Read from DEFAULT_VAT_RATE, because a rate of zero is a decision, not a
 * default. An operator who has not configured one gets no VAT line, which
 * is correct for a tax-exempt operator and quietly wrong for everyone else.
 */
export function defaultVatRate(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env.DEFAULT_VAT_RATE;
  if (!raw) return 0;

  const parsed = Number.parseFloat(raw.trim());
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return 0;
  return parsed;
}

export async function generateInvoices(
  tenantId: string,
  periodStart: Date,
  options: GenerateInvoicesOptions = {},
): Promise<GenerateInvoicesResult> {
  const periodEnd = options.periodEnd ?? addUnit(periodStart, "month", 1);

  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await withTenant(tenantId, (tx) =>
        generateInvoicesOnce(tx, tenantId, periodStart, periodEnd, options),
      );
    } catch (err) {
      lastError = err;
      if (!isUniqueViolation(err) || attempt === MAX_ATTEMPTS) throw err;
      // The transaction rolled back, so nothing was written. Take the number
      // sequence again and try once more.
    }
  }

  throw lastError;
}

async function generateInvoicesOnce(
  tx: TenantClient,
  tenantId: string,
  periodStart: Date,
  periodEnd: Date,
  options: GenerateInvoicesOptions,
): Promise<GenerateInvoicesResult> {
  // Serialise the invoice runs for this tenant, so two of them cannot pick
  // the same invoice number.
  // The lock is taken inside the transaction, so it is released when the
  // transaction ends. It is wrapped in a subquery because
  // pg_advisory_xact_lock returns void, and Prisma cannot deserialise a
  // void column out of a raw query.
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${`invoices:${tenantId}`})::bigint)) AS lock`;

  const vatRate = options.vatRate ?? defaultVatRate();
  const accounts = await resolveInvoiceAccounts(tx, tenantId, vatRate > 0);

  const subscriptions = await tx.subscription.findMany({
    where: {
      tenantId,
      currentPeriodStart: { gte: periodStart, lt: periodEnd },
      // A staff account is on the network and not on the invoice.
      //
      // The flag lives on the customer because it is a fact about the
      // person — a staff member with a second line at home is still staff.
      // They still consume bandwidth, still appear on every network report
      // and still count as a subscriber; they are simply never billed.
      customer: { isStaff: false },
    },
    include: { plan: true },
  });

  const subscriptionIds = subscriptions.map((s) => s.id);

  const [existingInvoices, allNumbers] = await Promise.all([
    subscriptionIds.length > 0
      ? tx.invoice.findMany({
          where: { tenantId, subscriptionId: { in: subscriptionIds } },
          select: { id: true, subscriptionId: true, number: true, lines: true },
        })
      : Promise.resolve([]),
    tx.invoice.findMany({
      where: { tenantId },
      select: { number: true },
      orderBy: { number: "desc" },
      take: 200,
    }),
  ]);

  const periodKeys = subscriptions.map((s) =>
    invoicePeriodKey(s.id, s.currentPeriodStart),
  );

  const postedEntries =
    periodKeys.length > 0
      ? await tx.journalEntry.findMany({
          where: { tenantId, reference: { in: periodKeys } },
          select: { reference: true },
        })
      : [];

  const { drafts, skipped } = planInvoices({
    tenantId,
    periodStart,
    periodEnd,
    subscriptions: subscriptions.map((s) => ({
      id: s.id,
      customerId: s.customerId,
      planId: s.planId,
      planName: s.plan.name,
      priceMinor: s.plan.priceMinor,
      status: s.status,
      currentPeriodStart: s.currentPeriodStart,
      currentPeriodEnd: s.currentPeriodEnd,
      cycleAnchor: s.cycleAnchor,
    })),
    existingInvoices,
    postedReferences: postedEntries
      .map((e) => e.reference)
      .filter((r): r is string => typeof r === "string"),
    existingNumbers: allNumbers.map((n) => n.number),
    accounts,
    entryDate: periodEnd,
    issuedAt: new Date(),
    dueDays: options.dueDays,
    vatRate,
    prefix: options.prefix,
  });

  const invoices: GeneratedInvoice[] = [];

  for (const draft of drafts) {
    // The two entries, then the invoice itself — all in one transaction,
    // so either the customer owes the money and the service is recognised,
    // or none of it happened.
    //
    // The order matters: the receivable comes first, because it is the
    // fact the invoice is about. The service recognition follows.
    await postLedgerEntry(tx, draft.invoiceEntry);
    await postLedgerEntry(tx, draft.serviceEntry);

    const invoice = await tx.invoice.create({
      data: {
        tenantId,
        customerId: draft.customerId,
        subscriptionId: draft.subscriptionId,
        number: draft.number,
        status: "open",
        issuedAt: draft.issuedAt,
        dueAt: draft.dueAt,
        subtotalMinor: draft.subtotalMinor,
        vatMinor: draft.vatMinor,
        totalMinor: draft.totalMinor,
        currency: draft.currency,
        lines: draft.lines as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });

    /*
     * Spend the credit the customer is holding.
     *
     * An overpayment is not a rounding error that vanishes — it is the
     * customer's money, and the next bill is what it should be spent on.
     * The credit came in earlier and the receivable was credited then, so
     * applying it here settles the document without moving money twice.
     *
     * A customer who paid for two months and has one month left on their
     * bill should receive a bill that is already settled, not a bill and a
     * credit balance they have to reconcile with the operator by hand.
     */
    const creditApplied = await applyCreditToInvoices(tx, {
      tenantId,
      customerId: draft.customerId,
      invoiceId: invoice.id,
      amountOwedMinor: draft.totalMinor,
    });

    // The credit has already been taken off the customer's balance and
    // added to the invoice's paid figure. What is left to say is that this
    // bill was settled by credit rather than by cash, and that belongs in
    // the one invoice.created event below — not in a second one.
    const settledByCreditMinor = creditApplied;

    if (options.rollPeriod) {
      const next = addUnit(draft.periodStart, "month", 1);
      await tx.subscription.update({
        where: { id: draft.subscriptionId },
        data: {
          currentPeriodStart: next,
          currentPeriodEnd: addUnit(draft.periodEnd, "month", 1),
        },
      });
    }

    /*
     * The invoice document and the webhook that announces it are written in
     * the same transaction, so a billing run cannot produce an invoice that
     * no integration ever hears about — and cannot announce one it then rolls
     * back. See emitEventInTx for why that matters and why it cannot throw.
     */
    await emitEventInTx(tx, tenantId, "invoice.created", {
      invoiceId: invoice.id,
      number: draft.number,
      customerId: draft.customerId,
      subscriptionId: draft.subscriptionId,
      totalMinor: draft.totalMinor.toString(),
      vatMinor: draft.vatMinor.toString(),
      currency: draft.currency,
      dueAt: draft.dueAt.toISOString(),
      ...(settledByCreditMinor > 0n
        ? { settledByCreditMinor: settledByCreditMinor.toString() }
        : {}),
    });

    invoices.push({
      id: invoice.id,
      number: draft.number,
      subscriptionId: draft.subscriptionId,
      totalMinor: draft.totalMinor,
    });
  }

  return { periodStart, periodEnd, invoices, skipped };
}

/**
 * The ledger accounts a revenue recognition needs.
 *
 * A missing account is an error that names the code, not a silently skipped
 * posting — see `resolveAccounts` in the ledger module.
 */
async function resolveInvoiceAccounts(
  tx: TenantClient,
  tenantId: string,
  withVat: boolean,
): Promise<RevenueAccounts> {
  const codes: string[] = [
    // The receivable, because an invoice that does not debit it does not
    // say the customer owes anything.
    CHART_CODES.accountsReceivable,
    CHART_CODES.deferredRevenue,
    CHART_CODES.subscriptionRevenue,
  ];
  if (withVat) codes.push(CHART_CODES.vatOutput);

  const resolved = await resolveAccounts(tx, tenantId, codes);

  return {
    accountsReceivable: resolved.get(CHART_CODES.accountsReceivable)!,
    deferredRevenue: resolved.get(CHART_CODES.deferredRevenue)!,
    subscriptionRevenue: resolved.get(CHART_CODES.subscriptionRevenue)!,
    vatOutput: withVat ? resolved.get(CHART_CODES.vatOutput)! : null,
  };
}
