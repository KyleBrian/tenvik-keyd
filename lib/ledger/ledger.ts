/**
 * Double-entry ledger.
 *
 * Every amount the platform handles is posted here. The rules:
 *
 *   - An entry has two or more lines, and the debits must equal the credits.
 *   - A line populates exactly one side. The other side is absent, not zero,
 *     and the balance arithmetic coalesces it — `bigint + undefined` is a
 *     runtime TypeError, not a zero.
 *   - A posted entry is never edited and never deleted. A correction is a
 *     reversal: a new entry that mirrors the original and points back at it.
 *
 * The arithmetic is pure so it can be tested without a database. The database
 * constraints in prisma/migrations/0002_ledger_constraints.sql enforce the
 * same invariants, which is what stops a bug in the calling code from
 * producing an unbalanced ledger.
 */

export type AccountType =
  | "asset"
  | "liability"
  | "equity"
  | "revenue"
  | "expense";

export interface LedgerLine {
  accountId: string;
  /** Absent on a credit line. */
  debitMinor?: bigint | null;
  /** Absent on a debit line. */
  creditMinor?: bigint | null;
  memo?: string | null;
}

export interface LedgerEntryDraft {
  tenantId: string;
  entryDate: Date;
  memo: string;
  reference?: string | null;
  paymentId?: string | null;
  /** Set on a reversal: the entry being reversed. */
  reversesId?: string | null;
  lines: LedgerLine[];
}

export interface PaymentAccounts {
  cash: string;
  accountsReceivable: string;
}

/** Coalesce an absent side to zero. Never do `bigint + undefined`. */
function side(value: bigint | null | undefined): bigint {
  return value ?? 0n;
}

/**
 * Throw unless the lines balance.
 *
 * Also rejects a line with both sides populated, because such a line makes
 * the balance check meaningless — it can hide an error instead of surfacing
 * one.
 */
export function assertBalanced(lines: LedgerLine[]): void {
  if (lines.length < 2) {
    throw new Error(
      `Ledger entry needs at least two lines, got ${lines.length}`,
    );
  }

  let debits = 0n;
  let credits = 0n;

  for (const line of lines) {
    const debit = side(line.debitMinor);
    const credit = side(line.creditMinor);

    if (debit !== 0n && credit !== 0n) {
      throw new Error(
        `Line on account ${line.accountId} populates both debit and credit`,
      );
    }
    if (debit === 0n && credit === 0n) {
      throw new Error(
        `Line on account ${line.accountId} populates neither side`,
      );
    }
    if (debit < 0n || credit < 0n) {
      throw new Error(
        `Line on account ${line.accountId} has a negative amount`,
      );
    }

    debits += debit;
    credits += credit;
  }

  if (debits !== credits) {
    throw new Error(
      `Ledger entry does not balance: debits ${debits} vs credits ${credits}`,
    );
  }
}

/**
 * Per-account balance of a set of lines.
 *
 * Positive is a debit balance (assets up), negative is a credit balance
 * (revenue up). The whole system sums to zero for any closed period.
 */
export function trialBalance(lines: LedgerLine[]): Map<string, bigint> {
  const balances = new Map<string, bigint>();

  for (const line of lines) {
    const debit = side(line.debitMinor);
    const credit = side(line.creditMinor);
    const current = balances.get(line.accountId) ?? 0n;
    balances.set(line.accountId, current + debit - credit);
  }

  return balances;
}

/**
 * Post a customer payment.
 *
 * Cash up, receivables down. The payment settles an amount the customer
 * already owed, so the money moves from the receivable account into cash.
 */
export function buildPaymentEntry(params: {
  tenantId: string;
  entryDate: Date;
  paymentId: string;
  customerId: string;
  amountMinor: bigint;
  accounts: PaymentAccounts;
}): LedgerEntryDraft {
  const entry: LedgerEntryDraft = {
    tenantId: params.tenantId,
    entryDate: params.entryDate,
    memo: `Payment received from customer ${params.customerId}`,
    paymentId: params.paymentId,
    lines: [
      { accountId: params.accounts.cash, debitMinor: params.amountMinor },
      { accountId: params.accounts.accountsReceivable, creditMinor: params.amountMinor },
    ],
  };

  assertBalanced(entry.lines);
  return entry;
}

/**
 * Reverse a posted entry.
 *
 * The reversal is a new entry with the opposite sides and a pointer to the
 * original. Nothing about the original is changed — the ledger is append
 * only, so history stays auditable.
 */
export function buildReversalEntry(params: {
  tenantId: string;
  entryDate: Date;
  originalEntryId: string;
  paymentId: string;
  customerId?: string;
  amountMinor: bigint;
  accounts: PaymentAccounts;
}): LedgerEntryDraft {
  const entry: LedgerEntryDraft = {
    tenantId: params.tenantId,
    entryDate: params.entryDate,
    memo: `Reversal of entry ${params.originalEntryId}`,
    paymentId: params.paymentId,
    reversesId: params.originalEntryId,
    lines: [
      { accountId: params.accounts.cash, creditMinor: params.amountMinor },
      { accountId: params.accounts.accountsReceivable, debitMinor: params.amountMinor },
    ],
  };

  assertBalanced(entry.lines);
  return entry;
}

/**
 * Raise an invoice against a customer.
 *
 * THE ACCOUNTS THIS ENTRY MOVES
 * ------------------------------
 *   Accounts receivable   UP   — the customer now owes us this money.
 *   Deferred revenue      UP   — we have the money but have not earned it.
 *   Output VAT            UP   — the tax point is the invoice, so the tax
 *                                 is recognised when the invoice is raised.
 *
 * WHY THERE USED TO BE NO RECEIVABLE HERE
 * ---------------------------------------
 * The invoice's entry used to debit deferred revenue and credit revenue,
 * and nothing debited accounts receivable. So the receivable account was
 * only ever credited — by payments — and it carried a permanent credit
 * balance that meant the opposite of what a receivable means: it said the
 * customers owed the operator nothing, when the operator was owed all of
 * it.
 *
 * And deferred revenue was debited without ever being credited, so it sat
 * at a negative balance, which is not a thing an account can do.
 *
 * So this entry is the one that says a customer owes money, and the
 * service-delivery entry below is the one that says it was earned.
 */

/**
 * Raise an invoice against a customer.
 *
 * The receivable is debited with the WHOLE of the invoice — the net and
 * the tax — because that is what the customer owes in total. Deferred
 * revenue and output VAT are credited with their own parts, so the tax is
 * never revenue and the unearned part is never the customer's debt.
 */
export function buildInvoiceIssuedEntry(params: {
  tenantId: string;
  entryDate: Date;
  subscriptionId: string;
  customerId: string;
  subtotalMinor: bigint;
  vatMinor?: bigint;
  accounts: {
    accountsReceivable: string;
    deferredRevenue: string;
    vatOutput?: string | null;
  };
  reference?: string | null;
  memo?: string;
}): LedgerEntryDraft {
  const vatMinor = params.vatMinor ?? 0n;

  if (vatMinor > 0n && !params.accounts.vatOutput) {
    throw new Error(
      "VAT was charged but no VAT output account was resolved for the tenant",
    );
  }

  const total = params.subtotalMinor + vatMinor;

  const lines: LedgerLine[] = [
    {
      accountId: params.accounts.accountsReceivable,
      debitMinor: total,
    },
    {
      accountId: params.accounts.deferredRevenue,
      creditMinor: params.subtotalMinor,
    },
  ];

  if (vatMinor > 0n) {
    lines.push({
      accountId: params.accounts.vatOutput!,
      creditMinor: vatMinor,
    });
  }

  const entry: LedgerEntryDraft = {
    tenantId: params.tenantId,
    entryDate: params.entryDate,
    memo:
      params.memo ??
      `Invoice raised for subscription ${params.subscriptionId}`,
    reference: params.reference ?? null,
    lines,
  };

  assertBalanced(entry.lines);
  return entry;
}

/**
 * Recognise a subscription payment.
 *
 * Subscription revenue is deferred when the service is delivered and
 * recognised at the end of the period it covers, so a payment received in
 * advance sits in deferred revenue rather than revenue.
 */
export function buildServiceDeliveryEntry(params: {
  tenantId: string;
  entryDate: Date;
  subscriptionId: string;
  customerId: string;
  amountMinor: bigint;
  accounts: {
    deferredRevenue: string;
    subscriptionRevenue: string;
  };
}): LedgerEntryDraft {
  const entry: LedgerEntryDraft = {
    tenantId: params.tenantId,
    entryDate: params.entryDate,
    memo: `Service delivered for subscription ${params.subscriptionId}`,
    lines: [
      {
        accountId: params.accounts.deferredRevenue,
        debitMinor: params.amountMinor,
      },
      {
        accountId: params.accounts.subscriptionRevenue,
        creditMinor: params.amountMinor,
      },
    ],
  };

  assertBalanced(entry.lines);
  return entry;
}

/**
 * Format a MikroTik rate limit.
 *
 * MikroTik's `Mikrotik-Rate-Limit` is "rx/tx" where rx is the client's
 * upload and tx is the client's download. Getting that order wrong is the
 * most common cause of "the speeds are backwards" reports, so the order is
 * fixed here in one place.
 *
 * Suffixes are absolute, not relative: 20000 kbps is 20M, never 20M/1000.
 */
export function toMikrotikRateLimit(
  downloadKbps: number,
  uploadKbps: number,
): string {
  return `${formatRate(uploadKbps)}/${formatRate(downloadKbps)}`;
}

function formatRate(kbps: number): string {
  const safe = Number.isFinite(kbps) && kbps > 0 ? Math.floor(kbps) : 0;
  if (safe === 0) return "0k";
  // Only whole megabits convert cleanly; anything else stays in kilobits
  // rather than being rounded into a number the customer did not buy.
  if (safe >= 1000 && safe % 1000 === 0) return `${safe / 1000}M`;
  return `${safe}k`;
}
