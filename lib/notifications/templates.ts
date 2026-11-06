/**
 * Message templates.
 *
 * The content of a message to a customer is a product decision, so it lives in
 * one file where somebody who is not a programmer can read it and argue with
 * it. Nothing outside this file builds a notification body by pasting strings
 * together: a caller picks a kind, hands over the facts, and gets the
 * finished message back.
 *
 * Two rules the copy follows.
 *
 *   1. Say what actually happened and what the customer has to do next. A
 *      dunning message that never says the service will be suspended is a
 *      message the customer scrolls past, and the invoice is collected later
 *      or not at all. A message that says the service "might" be suspended
 *      on a day the platform actually suspends it is worse than no message.
 *
 *   2. Do not promise what the platform does not do. There is no promise of a
 *      reconnection time, no claim that a payment is applied instantly, and
 *      no invented USSD code. The platform does three things: it takes the
 *      money, it moves the subscription, and it tells the customer. The copy
 *      says exactly those, and no more.
 *
 * Amounts are BigInt minor units, never a float. Dates are rendered in UTC,
 * which is how the platform stores them: a timestamp written at 23:00 UTC is
 * stored as 23:00, so formatting it in the server's local time zone would
 * show the customer a different day than the one printed on their invoice.
 */

import { formatMoney } from "@/lib/analytics";

/** The kinds of message the platform sends. */
export const NOTIFICATION_KINDS = [
  "receipt",
  "expiry_warning",
  "dunning",
  "suspension",
  "reactivation",
] as const;

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Narrow an untrusted string (a database column, a job payload) to a kind. */
export function isNotificationKind(value: string): value is NotificationKind {
  return (NOTIFICATION_KINDS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Contexts
// ---------------------------------------------------------------------------

/**
 * The facts every customer message has.
 *
 * `accessNumber` is the reference the customer actually sees: the account
 * number on the bill, which is also the M-Pesa account reference and the
 * root of the RADIUS username. It is the one string that lets a customer
 * tie a message on their handset to a bill.
 */
export interface CustomerMessageContext {
  /** The customer's name as the operator has it. */
  customerName: string;
  /** The account number on the bill, e.g. "ACC0001". */
  accessNumber: string;
  /** ISO 4217 code. Defaults to KES, which is what the platform bills in. */
  currency?: string;
}

export interface ReceiptContext extends CustomerMessageContext {
  kind: "receipt";
  /** The amount paid, in minor units (cents). */
  amountMinor: bigint;
  /** The invoice the payment settles. */
  invoiceNumber: string;
  /** When the payment was received. */
  paidOn: Date;
}

export interface ExpiryWarningContext extends CustomerMessageContext {
  kind: "expiry_warning";
  /** The day the current service period ends. */
  expiresOn: Date;
  /** Whole days left before that day. */
  daysRemaining: number;
  /** The invoice to pay, when one has already been raised. */
  invoiceNumber?: string;
  /** The amount on that invoice. */
  amountMinor?: bigint;
  /** When that invoice falls due. */
  dueOn?: Date;
}

export interface DunningContext extends CustomerMessageContext {
  kind: "dunning";
  /** The amount owed, in minor units (cents). */
  amountMinor: bigint;
  /** The invoice that is unpaid. */
  invoiceNumber: string;
  /** When the invoice fell due. */
  dueOn: Date;
  /** Whole days past the due date. */
  daysOverdue: number;
  /**
   * The day access is withdrawn, when the operator has fixed one. Left out
   * when it is not fixed, because naming a day the platform does not act on
   * is a promise the platform does not keep.
   */
  suspendOn?: Date;
}

export interface SuspensionContext extends CustomerMessageContext {
  kind: "suspension";
  /** The amount owed, in minor units (cents). */
  amountMinor: bigint;
  /** The invoice that is still unpaid. */
  invoiceNumber: string;
  /** When the invoice fell due. */
  dueOn: Date;
  /** Whole days past the due date. */
  daysOverdue: number;
  /** The day access was withdrawn. */
  suspendedOn: Date;
}

export interface ReactivationContext extends CustomerMessageContext {
  kind: "reactivation";
  /** The amount paid, in minor units (cents). */
  amountMinor: bigint;
  /** The invoice the payment settles. */
  invoiceNumber: string;
  /** When the payment was received. */
  paidOn: Date;
}

export type TemplateContext =
  | ReceiptContext
  | ExpiryWarningContext
  | DunningContext
  | SuspensionContext
  | ReactivationContext;

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

/**
 * Payment received.
 *
 * Confirms the money and says which invoice it settles. It does not claim
 * anything about the line: whether the subscription is active, and what the
 * next period costs, is a separate message with separate facts.
 */
export function renderReceipt(context: ReceiptContext): string {
  const amount = money(context.amountMinor, context.currency);

  return [
    `Hi ${context.customerName}, we have received your payment of ${amount} for invoice ${context.invoiceNumber}.`,
    `Access number: ${context.accessNumber}`,
    `Paid on: ${formatDate(context.paidOn)}`,
  ].join("\n");
}

/**
 * The service period is about to end.
 *
 * Says when access ends, how long that is, and what to do about it. When an
 * invoice has already been raised, the message names it and the amount — a
 * customer who is told the date but not the bill has to call the office.
 */
export function renderExpiryWarning(context: ExpiryWarningContext): string {
  const days = plural(context.daysRemaining, "day");
  const lines = [
    `Hi ${context.customerName}, your internet service on access number ${context.accessNumber} ends on ${formatDate(context.expiresOn)}, in ${days}.`,
  ];

  if (context.invoiceNumber && context.amountMinor !== undefined) {
    lines.push(
      `To keep your access, pay invoice ${context.invoiceNumber} for ${money(context.amountMinor, context.currency)}` +
        (context.dueOn ? ` by ${formatDate(context.dueOn)}` : "") +
        `, using M-Pesa and account number ${context.accessNumber} as the account reference.`,
    );
    lines.push(
      `If invoice ${context.invoiceNumber} is not paid by ${formatDate(context.expiresOn)}, your access is withdrawn.`,
    );
  } else {
    lines.push(
      `To keep your access, renew before ${formatDate(context.expiresOn)}. If you do not renew, your access is withdrawn on that day.`,
    );
  }

  return lines.join("\n");
}

/**
 * The invoice is unpaid and past its due date.
 *
 * The consequence is stated: access is suspended. The next step is stated
 * too, and it is a step the customer can actually take without talking to
 * anybody — pay the named invoice by M-Pesa, quoting the account number.
 */
export function renderDunning(context: DunningContext): string {
  const amount = money(context.amountMinor, context.currency);
  const overdue = plural(context.daysOverdue, "day");

  const consequence = context.suspendOn
    ? `Access number ${context.accessNumber} will be suspended on ${formatDate(context.suspendOn)} if invoice ${context.invoiceNumber} is not paid.`
    : `Access number ${context.accessNumber} will be suspended if invoice ${context.invoiceNumber} is not paid.`;

  return [
    `Hi ${context.customerName}, invoice ${context.invoiceNumber} for ${amount} is ${overdue} overdue. It was due on ${formatDate(context.dueOn)}.`,
    consequence,
    `To keep your access, pay ${amount} with M-Pesa, using account number ${context.accessNumber} as the account reference.`,
  ].join("\n");
}

/**
 * Access has been withdrawn.
 *
 * Says what was withdrawn, why, and how to get it back. The restore is
 * stated as a consequence of payment — the platform restores access when the
 * money arrives — and no reconnection time is invented.
 */
export function renderSuspension(context: SuspensionContext): string {
  const amount = money(context.amountMinor, context.currency);
  const overdue = plural(context.daysOverdue, "day");

  return [
    `Hi ${context.customerName}, your access to the internet service on ${context.accessNumber} was suspended on ${formatDate(context.suspendedOn)} because invoice ${context.invoiceNumber} for ${amount} is unpaid. It was due on ${formatDate(context.dueOn)}, ${overdue} ago.`,
    `To get your access back, pay ${amount} with M-Pesa, using account number ${context.accessNumber} as the account reference. Your access is restored when the payment is received.`,
  ].join("\n");
}

/**
 * Payment received and access restored.
 *
 * Only queued once the subscription is actually back, so that "has been
 * restored" is a statement about the past and not a promise about the
 * future.
 */
export function renderReactivation(context: ReactivationContext): string {
  const amount = money(context.amountMinor, context.currency);

  return [
    `Hi ${context.customerName}, we have received your payment of ${amount} for invoice ${context.invoiceNumber}. Your access on ${context.accessNumber} has been restored.`,
    `Payment received on ${formatDate(context.paidOn)}`,
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/**
 * Render the message for a context.
 *
 * The kind travels with the context, so a caller cannot pair a receipt
 * template with a suspension's facts by mistake.
 */
export function renderTemplate(context: TemplateContext): string {
  switch (context.kind) {
    case "receipt":
      return renderReceipt(context);
    case "expiry_warning":
      return renderExpiryWarning(context);
    case "dunning":
      return renderDunning(context);
    case "suspension":
      return renderSuspension(context);
    case "reactivation":
      return renderReactivation(context);
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "12 March 2026", in UTC, which is how the platform stores timestamps. */
export function formatDate(date: Date): string {
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** "KES 1,200.50" — the platform's own money format, in minor units. */
function money(minor: bigint, currency?: string): string {
  return formatMoney(minor, currency ?? "KES");
}

/** "1 day" / "5 days" — the number and the noun agree. */
function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
