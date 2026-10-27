/**
 * Ledger posting.
 *
 * The pure arithmetic lives in `src/lib/ledger/ledger.ts`. This module is the
 * half that talks to the database, and it is deliberately thin: resolve the
 * accounts, check the entry balances, write the entry and its lines, and get
 * out of the way.
 *
 * Three rules are enforced here rather than left to the caller:
 *
 *   1. An entry is written only if it balances. `assertBalanced` runs before
 *      the write, and the database has a deferred constraint trigger behind
 *      it, so a bug in the calling code cannot produce an unbalanced ledger.
 *   2. A posted entry is never edited and never deleted. A correction is a
 *      reversal: a new entry with the opposite lines that points back at the
 *      original.
 *   3. An absent side is zero, never undefined. `bigint + undefined` is a
 *      runtime TypeError, and a line that populates neither side is a
 *      constraint violation.
 *
 * Every write happens inside the transaction the caller passes in, so the
 * journal entry and its lines commit together or not at all.
 */

import {
  assertBalanced,
  buildPaymentEntry,
  buildServiceDeliveryEntry,
  type LedgerEntryDraft,
  type LedgerLine,
} from "./ledger";
import type { TenantClient } from "@/lib/db";

/**
 * The chart of accounts, by code.
 *
 * The codes are seeded per tenant, so they are the stable handle for an
 * account — an account id is a uuid and changes between environments.
 */
export const CHART_CODES = {
  /** Cash on hand — money collected in the office. */
  cash: "1000",
  /** M-Pesa float — money in the mobile money account. */
  mpesaFloat: "1100",
  /** What customers owe. */
  accountsReceivable: "1200",
  /** Money taken but not yet earned. */
  deferredRevenue: "2000",
  /** Output VAT, when the tenant is VAT registered. */
  vatOutput: "2100",
  /** Earned subscription revenue. */
  subscriptionRevenue: "4000",
  /** What the service cost to deliver. */
  bandwidthCost: "5000",
} as const;

export type ChartCode = (typeof CHART_CODES)[keyof typeof CHART_CODES];

/** Human names, used to make a missing-account error readable. */
const CHART_NAMES: Record<string, string> = {
  "1000": "Cash on Hand",
  "1100": "M-Pesa Float",
  "1200": "Accounts Receivable",
  "2000": "Deferred Revenue",
  "2100": "VAT Output",
  "4000": "Subscription Revenue",
  "5000": "Bandwidth Cost",
};

export interface LedgerAccountIds {
  cash: string;
  mpesaFloat: string;
  accountsReceivable: string;
  deferredRevenue: string;
  vatOutput: string;
  subscriptionRevenue: string;
  bandwidthCost: string;
}

/**
 * Thrown when a tenant's chart of accounts is missing a code.
 *
 * The code is named in the message on purpose: an operator who sees
 * "Ledger account 2000 (Deferred Revenue) is missing for tenant ..." knows
 * exactly what to seed, without reading the stack trace.
 */
export class MissingLedgerAccountError extends Error {
  constructor(
    public readonly codes: string[],
    public readonly tenantId: string,
  ) {
    const named = codes
      .map((code) => `${code} (${CHART_NAMES[code] ?? "unknown account"})`)
      .join(", ");
    super(
      `Ledger account ${named} is missing for tenant ${tenantId}. ` +
        `Seed the chart of accounts before posting to the ledger.`,
    );
    this.name = "MissingLedgerAccountError";
  }
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

/**
 * Resolve chart codes to account ids for one tenant.
 *
 * Throws `MissingLedgerAccountError` naming every code that is not there.
 * A partial resolution is never returned: half a chart of accounts produces
 * half a ledger, which is worse than no ledger.
 */
export async function resolveAccounts(
  tx: TenantClient,
  tenantId: string,
  codes: string[],
): Promise<Map<string, string>> {
  const wanted = [...new Set(codes)];
  if (wanted.length === 0) return new Map();

  const accounts = await tx.ledgerAccount.findMany({
    where: { tenantId, code: { in: wanted } },
    select: { id: true, code: true },
  });

  const byCode = new Map(accounts.map((a) => [a.code, a.id]));
  const missing = wanted.filter((code) => !byCode.has(code));

  if (missing.length > 0) {
    throw new MissingLedgerAccountError(missing, tenantId);
  }

  return byCode;
}

/** Resolve the whole seeded chart of accounts. */
export async function resolveChart(
  tx: TenantClient,
  tenantId: string,
): Promise<LedgerAccountIds> {
  const accounts = await resolveAccounts(tx, tenantId, Object.values(CHART_CODES));

  const id = (code: string): string => {
    const found = accounts.get(code);
    if (!found) {
      // Unreachable: resolveAccounts already threw for a missing code.
      throw new MissingLedgerAccountError([code], tenantId);
    }
    return found;
  };

  return {
    cash: id(CHART_CODES.cash),
    mpesaFloat: id(CHART_CODES.mpesaFloat),
    accountsReceivable: id(CHART_CODES.accountsReceivable),
    deferredRevenue: id(CHART_CODES.deferredRevenue),
    vatOutput: id(CHART_CODES.vatOutput),
    subscriptionRevenue: id(CHART_CODES.subscriptionRevenue),
    bandwidthCost: id(CHART_CODES.bandwidthCost),
  };
}

// ---------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------

export interface NormalizedLedgerLine {
  accountId: string;
  debitMinor: bigint;
  creditMinor: bigint;
  memo: string | null;
}

/**
 * Coerce an absent side to zero.
 *
 * The ledger lines table stores both sides as NOT NULL integers, and the
 * arithmetic treats an absent side as zero. Doing the coercion in one place
 * means no caller has to remember it, and `bigint + undefined` can never
 * happen.
 */
export function normalizeLines(lines: LedgerLine[]): NormalizedLedgerLine[] {
  return lines.map((line) => ({
    accountId: line.accountId,
    debitMinor: line.debitMinor ?? 0n,
    creditMinor: line.creditMinor ?? 0n,
    memo: line.memo ?? null,
  }));
}

/**
 * Mirror a set of lines: debits become credits and the other way round.
 *
 * Used to build a reversal. The mirrored lines balance if the originals did,
 * because the totals simply swap.
 */
export function mirrorLines(
  lines: Array<{
    accountId: string;
    debitMinor: bigint | null | undefined;
    creditMinor: bigint | null | undefined;
    memo?: string | null;
  }>,
): LedgerLine[] {
  return lines.map((line) => ({
    accountId: line.accountId,
    debitMinor: line.creditMinor ?? 0n,
    creditMinor: line.debitMinor ?? 0n,
    memo: line.memo ?? null,
  }));
}

// ---------------------------------------------------------------------------
// Posting
// ---------------------------------------------------------------------------

export interface PostOptions {
  /**
   * Post into a fiscal period that has been closed. Off by default: a closed
   * period is closed for a reason, and the entry belongs in the open one.
   */
  allowClosedPeriod?: boolean;
}

export interface PostResult {
  entryId: string;
  /** False when an identical entry was already there — the retry case. */
  created: boolean;
  lineCount: number;
}

/**
 * Take a tenant-scoped advisory lock for the duration of the transaction.
 *
 * The invoice number sequence and the "post this payment once" check are
 * read-then-write patterns, and a read-then-write race loses. The advisory
 * lock serialises the two workers that would otherwise pick the same number.
 */
async function lockKey(tx: TenantClient, key: string): Promise<void> {
  // Wrapped in a subquery because pg_advisory_xact_lock returns void, and
  // Prisma cannot deserialise a void column out of a raw query.
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)) AS lock`;
}

/**
 * Refuse to post into a closed fiscal period.
 *
 * A closed period has been reported on. Writing into it afterwards means the
 * report and the ledger disagree, and the only way to fix that is to edit a
 * posted entry — which this ledger does not allow.
 */
async function assertPeriodOpen(
  tx: TenantClient,
  tenantId: string,
  entryDate: Date,
): Promise<void> {
  const closed = await tx.fiscalPeriod.findFirst({
    where: {
      tenantId,
      status: "closed",
      startsOn: { lte: entryDate },
      endsOn: { gte: entryDate },
    },
    select: { name: true },
  });

  if (closed) {
    throw new Error(
      `Fiscal period "${closed.name}" is closed for tenant ${tenantId}; ` +
        `an entry dated ${entryDate.toISOString()} cannot be posted into it`,
    );
  }
}

/**
 * Write a journal entry and its lines.
 *
 * One transaction, one entry, one set of lines. The entry is checked for
 * balance before anything is written, and a line that populates both sides or
 * neither side is rejected — the first hides a mistake, the second is a
 * constraint violation waiting to happen.
 *
 * When the entry carries a reference, the reference is the idempotency key:
 * posting the same reference twice returns the entry that is already there
 * instead of writing a second one. The worker delivers jobs at-least-once, so
 * this is not an optimisation, it is the difference between one receipt and
 * two.
 */
export async function postLedgerEntry(
  tx: TenantClient,
  entry: LedgerEntryDraft,
  options: PostOptions = {},
): Promise<PostResult> {
  assertBalanced(entry.lines);

  const lines = normalizeLines(entry.lines);

  for (const line of lines) {
    if (line.debitMinor > 0n && line.creditMinor > 0n) {
      throw new Error(
        `Ledger line on account ${line.accountId} populates both debit and credit`,
      );
    }
    if (line.debitMinor === 0n && line.creditMinor === 0n) {
      throw new Error(
        `Ledger line on account ${line.accountId} populates neither side`,
      );
    }
  }

  if (entry.reference) {
    await lockKey(tx, `ledger:${entry.tenantId}:${entry.reference}`);

    const existing = await tx.journalEntry.findFirst({
      where: { tenantId: entry.tenantId, reference: entry.reference },
      select: { id: true, _count: { select: { lines: true } } },
    });

    if (existing) {
      return {
        entryId: existing.id,
        created: false,
        lineCount: existing._count.lines,
      };
    }
  }

  if (!options.allowClosedPeriod) {
    await assertPeriodOpen(tx, entry.tenantId, entry.entryDate);
  }

  const created = await tx.journalEntry.create({
    data: {
      tenantId: entry.tenantId,
      entryDate: entry.entryDate,
      memo: entry.memo,
      reference: entry.reference ?? null,
      paymentId: entry.paymentId ?? null,
      reversesId: entry.reversesId ?? null,
      lines: {
        create: lines.map((line) => ({
          accountId: line.accountId,
          debitMinor: line.debitMinor,
          creditMinor: line.creditMinor,
          memo: line.memo,
        })),
      },
    },
    select: { id: true },
  });

  return { entryId: created.id, created: true, lineCount: lines.length };
}

/**
 * Reverse a posted entry.
 *
 * The reversal is a new entry with the opposite lines that points back at the
 * original. Nothing about the original changes — the ledger is append only,
 * so the history stays auditable and a correction is visible as a correction.
 *
 * Reversing an entry that has already been reversed returns the existing
 * reversal rather than writing a second one.
 */
export async function reverseEntry(
  tx: TenantClient,
  entryId: string,
  reason: string,
  options: PostOptions & { tenantId?: string; entryDate?: Date } = {},
): Promise<PostResult> {
  const original = await tx.journalEntry.findFirst({
    where: {
      id: entryId,
      ...(options.tenantId ? { tenantId: options.tenantId } : {}),
    },
    include: { lines: true },
  });

  if (!original) {
    throw new Error(`Journal entry ${entryId} was not found`);
  }

  const already = await tx.journalEntry.findFirst({
    where: { reversesId: entryId },
    select: { id: true, _count: { select: { lines: true } } },
  });

  if (already) {
    return {
      entryId: already.id,
      created: false,
      lineCount: already._count.lines,
    };
  }

  const lines = mirrorLines(original.lines);

  const draft: LedgerEntryDraft = {
    tenantId: original.tenantId,
    entryDate: options.entryDate ?? new Date(),
    memo: `Reversal of entry ${entryId}: ${reason}`,
    reference: original.reference
      ? `reversal:${original.reference}`
      : `reversal:${entryId}`,
    paymentId: original.paymentId,
    reversesId: entryId,
    lines,
  };

  return postLedgerEntry(tx, draft, options);
}

// ---------------------------------------------------------------------------
// Payments and service delivery
// ---------------------------------------------------------------------------

export interface PaymentForPosting {
  id: string;
  tenantId: string;
  customerId: string;
  amountMinor: bigint;
  currency?: string;
  status?: string;
  settledAt?: Date | null;
  createdAt?: Date | null;
}

export interface PostPaymentOptions extends PostOptions {
  /**
   * Which account the money lands in. The platform collects through
   * M-Pesa, so the float is the default; a payment taken in the office goes
   * to cash on hand.
   */
  cashAccountCode?: string;
  entryDate?: Date;
}

/**
 * Post a settled payment.
 *
 * Cash up, receivables down: the money moves from what the customer owed into
 * money the platform holds. The entry is built by `buildPaymentEntry` from the
 * shared ledger module, so the shape of a payment entry is defined in one
 * place.
 */
export async function postPayment(
  tx: TenantClient,
  intent: PaymentForPosting,
  options: PostPaymentOptions = {},
): Promise<PostResult> {
  if (intent.amountMinor <= 0n) {
    throw new Error(
      `Payment ${intent.id} has a non-positive amount (${intent.amountMinor})`,
    );
  }

  const cashCode = options.cashAccountCode ?? CHART_CODES.mpesaFloat;
  const accounts = await resolveAccounts(tx, intent.tenantId, [
    cashCode,
    CHART_CODES.accountsReceivable,
  ]);

  const draft = buildPaymentEntry({
    tenantId: intent.tenantId,
    entryDate: options.entryDate ?? intent.settledAt ?? new Date(),
    paymentId: intent.id,
    customerId: intent.customerId,
    amountMinor: intent.amountMinor,
    accounts: {
      cash: accounts.get(cashCode)!,
      accountsReceivable: accounts.get(CHART_CODES.accountsReceivable)!,
    },
  });

  return postLedgerEntry(
    tx,
    {
      ...draft,
      // The reference is the idempotency key: a retried job must not post
      // the same receipt twice.
      reference: `payment:${intent.id}`,
    },
    options,
  );
}

export interface ServiceDeliveryInput {
  tenantId: string;
  subscriptionId: string;
  customerId: string;
  amountMinor: bigint;
  entryDate?: Date;
  reference?: string;
  memo?: string;
}

/**
 * Recognise revenue for delivered service.
 *
 * The money was taken when the customer paid, so it sat in deferred revenue.
 * Once the service has been delivered it is earned, and it moves from
 * deferred revenue to subscription revenue. The entry is built by
 * `buildServiceDeliveryEntry` from the shared ledger module.
 */
export async function postServiceDelivery(
  tx: TenantClient,
  input: ServiceDeliveryInput,
  options: PostOptions = {},
): Promise<PostResult> {
  if (input.amountMinor < 0n) {
    throw new Error(
      `Service delivery for subscription ${input.subscriptionId} has a negative amount`,
    );
  }

  const accounts = await resolveAccounts(tx, input.tenantId, [
    CHART_CODES.deferredRevenue,
    CHART_CODES.subscriptionRevenue,
  ]);

  const draft = buildServiceDeliveryEntry({
    tenantId: input.tenantId,
    entryDate: input.entryDate ?? new Date(),
    subscriptionId: input.subscriptionId,
    customerId: input.customerId,
    amountMinor: input.amountMinor,
    accounts: {
      deferredRevenue: accounts.get(CHART_CODES.deferredRevenue)!,
      subscriptionRevenue: accounts.get(CHART_CODES.subscriptionRevenue)!,
    },
  });

  return postLedgerEntry(
    tx,
    {
      ...draft,
      memo: input.memo ?? draft.memo,
      reference: input.reference ?? null,
    },
    options,
  );
}
