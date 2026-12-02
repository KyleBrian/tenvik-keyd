/**
 * The customer timeline.
 *
 * WHY THIS EXISTS
 *
 * An ISP's real problem is never "where is the customer's record" — it is
 * "what has happened to this person". The record answers that question for
 * the columns it has; it does not answer it for the six things that actually
 * come up when a customer rings:
 *
 *   - when did we last speak to them
 *   - what did we do to their service, and when
 *   - what have they paid, and what do they still owe
 *   - when were they last on the network
 *   - what did the last person who dealt with them write down
 *
 * Each of those lives in a different table, and each table was written by a
 * different track: billing owns the payments, support owns the tickets, the
 * network owns the sessions, the audit log owns the notes. An operator had to
 * open four screens to answer one question about one person.
 *
 * So this module reads all of them and merges them into ONE list, ordered by
 * time. It is a read model, not a new table: every row in it already exists
 * and is already owned by the track that wrote it. That matters — a CRM that
 * keeps its own copy of the customer's history is a CRM that drifts from the
 * truth within a week.
 *
 * WHERE NOTES LIVE
 *
 * There is no notes table, and adding one is a schema change this track does
 * not own. A note is an append-only, tenant-scoped, timestamped, attributed
 * event that must never be edited — which is exactly what the audit log
 * already is. So a note IS an audit row, with the action "customer.note_added"
 * and the note itself in the payload. One write, and it is both the note and
 * the audit of the note; there is no way to add a note that was not recorded.
 *
 * The cost of that decision is that the note text lives in a JSON column
 * rather than a typed one. The benefit is that the note is uneditable and
 * un-deletable for free, which is what a note about a customer must be.
 */

import { withTenant } from "./db";
import type { StaffSession } from "./auth";

/**
 * The kinds of thing that can happen to a customer.
 *
 * They are kept apart because they are read apart. A payment is money, a
 * network event is the service, a ticket is a conversation, and a note is
 * what the last person wrote down. Collapsing them into one "activity" row
 * would lose the distinction an operator is scanning for.
 */
export type CrmEventKind =
  | "note"
  | "account"
  | "service"
  | "ticket"
  | "payment"
  | "network"
  | "message";

export interface CrmEvent {
  id: string;
  at: Date;
  kind: CrmEventKind;
  title: string;
  detail: string | null;
  /** Money, in minor units. Null when the event is not about money. */
  amountMinor: bigint | null;
  status: string | null;
  /** Who did it, for the events a person did. */
  actor: string | null;
}

export interface CrmCustomer {
  id: string;
  accountNumber: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  location: string | null;
  status: string;
  createdAt: Date;
}

/** One row in the customer picker. */
export interface CrmCustomerSummary {
  id: string;
  accountNumber: string;
  fullName: string;
  phone: string | null;
  status: string;
  /** How many services the customer has. */
  subscriptions: number;
}

export interface CrmCustomerFacts {
  customer: CrmCustomer;
  events: CrmEvent[];
  stats: {
    subscriptions: number;
    activeSubscriptions: number;
    openTickets: number;
    /** What they have paid, settled payments only. */
    paidMinor: bigint;
    /** What they still owe: an invoice less what has been paid against it. */
    outstandingMinor: bigint;
    creditBalanceMinor: bigint;
    sessions: number;
    bytesIn: bigint;
    bytesOut: bigint;
    lastSessionAt: Date | null;
    workOrders: number;
  };
}

/**
 * The customer picker.
 *
 * The search is a database search and not a filter over a loaded list: an
 * ISP with four thousand customers cannot load four thousand customers to
 * show twenty of them. The four fields are the four things an operator
 * actually has when a customer rings — the name, the account number on the
 * bill, the phone number, and the email address.
 */
export async function listCrmCustomers(
  session: StaffSession,
  query: string | null,
  limit = 50,
): Promise<CrmCustomerSummary[]> {
  const tenantId = session.tenantId;
  const needle = (query ?? "").trim();

  return withTenant(tenantId, (tx) =>
    tx.customer
      .findMany({
        where: needle
          ? {
              OR: [
                { fullName: { contains: needle, mode: "insensitive" } },
                { accountNumber: { contains: needle, mode: "insensitive" } },
                { phone: { contains: needle } },
                { email: { contains: needle, mode: "insensitive" } },
              ],
            }
          : undefined,
        orderBy: { fullName: "asc" },
        take: limit,
        select: {
          id: true,
          accountNumber: true,
          fullName: true,
          phone: true,
          status: true,
          _count: { select: { subscriptions: true } },
        },
      })
      .then((rows) =>
        rows.map((row) => ({
          id: row.id,
          accountNumber: row.accountNumber,
          fullName: row.fullName,
          phone: row.phone,
          status: row.status,
          subscriptions: row._count.subscriptions,
        })),
      ),
  );
}

/**
 * Everything about one customer, in one tenant-scoped read.
 *
 * The customer is read WITH the rows that belong to them rather than with a
 * separate query per kind. Two reasons: the number of round trips stays
 * small, and — more importantly — every row is read at the same moment, so
 * the timeline cannot show a payment that arrived after the invoice it was
 * supposed to settle.
 */
export async function getCrmCustomerFacts(
  session: StaffSession,
  customerId: string,
): Promise<CrmCustomerFacts | null> {
  const tenantId = session.tenantId;

  return withTenant(tenantId, async (tx) => {
    const customer = await tx.customer.findFirst({
      where: { id: customerId, tenantId },
      select: {
        id: true,
        accountNumber: true,
        fullName: true,
        phone: true,
        email: true,
        location: true,
        status: true,
        createdAt: true,
        creditBalanceMinor: true,
        subscriptions: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            status: true,
            suspendReason: true,
            isTrial: true,
            installedAt: true,
            createdAt: true,
            endedAt: true,
            currentPeriodStart: true,
            currentPeriodEnd: true,
            plan: { select: { name: true, priceMinor: true } },
          },
        },
        tickets: {
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            reference: true,
            subject: true,
            status: true,
            priority: true,
            createdAt: true,
            resolvedAt: true,
          },
        },
        paymentIntents: {
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            amountMinor: true,
            status: true,
            currency: true,
            createdAt: true,
            settledAt: true,
            failedAt: true,
            mpesaReceiptNumber: true,
            failureReason: true,
            events: {
              orderBy: { receivedAt: "asc" },
              select: {
                id: true,
                provider: true,
                eventType: true,
                receivedAt: true,
              },
            },
          },
        },
        invoices: {
          orderBy: { issuedAt: "desc" },
          select: {
            id: true,
            number: true,
            status: true,
            totalMinor: true,
            amountPaidMinor: true,
            issuedAt: true,
            dueAt: true,
            paidAt: true,
          },
        },
        technicianJobs: {
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            reference: true,
            kind: true,
            status: true,
            scheduledFor: true,
            completedAt: true,
            createdAt: true,
          },
        },
      },
    });

    if (!customer) return null;

    const subscriptionIds = customer.subscriptions.map((s) => s.id);

    // The audit rows for this customer.
    //
    // Two scopes: the rows about the customer as a person, and the rows
    // about the services they hold. A plan change is written against the
    // subscription, not against the customer, so a timeline that only read
    // the customer rows would miss every change an operator most wants to
    // see.
    const auditRows = await tx.auditLog.findMany({
      where: {
        tenantId,
        OR: [
          { entity: "customer", entityId: customer.id },
          ...(subscriptionIds.length > 0
            ? [
                {
                  entity: "subscription",
                  entityId: { in: subscriptionIds },
                },
              ]
            : []),
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: {
        id: true,
        action: true,
        entity: true,
        entityId: true,
        actorIdentity: { select: { fullName: true } },
        actorStaffId: true,
        actorRole: true,
        after: true,
        createdAt: true,
      },
    });

    // The network sessions. The newest ones only — a customer with a year
    // of daily sessions would put a thousand rows in front of the operator,
    // and the thousandth session says nothing the hundredth did not.
    const sessions = await tx.networkSessionLog.findMany({
      where: { tenantId, subscriberId: { in: subscriptionIds } },
      orderBy: { startedAt: "desc" },
      take: 40,
      select: {
        id: true,
        subscriberId: true,
        accessType: true,
        ipAddress: true,
        macAddress: true,
        bytesIn: true,
        bytesOut: true,
        seconds: true,
        startedAt: true,
        endedAt: true,
      },
    });

    // The count of sessions, which is a different question from the list.
    const sessionTotals = await tx.networkSessionLog.aggregate({
      where: { tenantId, subscriberId: { in: subscriptionIds } },
      _count: { _all: true },
      _sum: { bytesIn: true, bytesOut: true },
      _max: { startedAt: true },
    });

    // The messages sent to this customer.
    //
    // Notifications carry a recipient and no customer id, so the link is the
    // phone number. That is the number the platform sends to, and it is the
    // one thing a customer will recognise: "we texted you" is a fact about
    // a contact, and the contact is the number.
    const notifications = customer.phone
      ? await tx.notification.findMany({
          where: { tenantId, recipient: customer.phone },
          orderBy: { createdAt: "desc" },
          take: 25,
          select: {
            id: true,
            kind: true,
            channel: true,
            body: true,
            status: true,
            createdAt: true,
            sentAt: true,
          },
        })
      : [];

    const events: CrmEvent[] = [];

    // The customer record itself, opened.
    events.push({
      id: `customer-created-${customer.id}`,
      at: customer.createdAt,
      kind: "account",
      title: "Account opened",
      detail: `Account ${customer.accountNumber}`,
      amountMinor: null,
      status: customer.status,
      actor: null,
    });

    for (const subscription of customer.subscriptions) {
      events.push({
        id: `subscription-${subscription.id}`,
        at: subscription.createdAt,
        kind: "service",
        title: `${subscription.plan.name} — service started`,
        detail: subscription.suspendReason
          ? `Suspended: ${subscription.suspendReason.replace(/_/g, " ")}`
          : null,
        amountMinor: subscription.plan.priceMinor,
        status: subscription.status,
        actor: null,
      });

      if (subscription.endedAt) {
        events.push({
          id: `subscription-ended-${subscription.id}`,
          at: subscription.endedAt,
          kind: "service",
          title: `${subscription.plan.name} — service ended`,
          detail: null,
          amountMinor: null,
          status: subscription.status,
          actor: null,
        });
      }
    }

    for (const ticket of customer.tickets) {
      events.push({
        id: `ticket-${ticket.id}`,
        at: ticket.createdAt,
        kind: "ticket",
        title: `Ticket ${ticket.reference} — ${ticket.subject}`,
        detail: null,
        amountMinor: null,
        status: ticket.status,
        actor: null,
      });

      if (ticket.resolvedAt) {
        events.push({
          id: `ticket-resolved-${ticket.id}`,
          at: ticket.resolvedAt,
          kind: "ticket",
          title: `Ticket ${ticket.reference} — resolved`,
          detail: null,
          amountMinor: null,
          status: "resolved",
          actor: null,
        });
      }
    }

    for (const payment of customer.paymentIntents) {
      events.push({
        id: `payment-${payment.id}`,
        at: payment.settledAt ?? payment.createdAt,
        kind: "payment",
        title: paymentLabel(payment.status),
        detail: payment.mpesaReceiptNumber
          ? `Receipt ${payment.mpesaReceiptNumber}`
          : (payment.failureReason ?? null),
        amountMinor: payment.amountMinor,
        status: payment.status,
        actor: null,
      });

      // The provider's own callbacks. They are what proves the payment
      // happened, and an operator chasing a "the money did not arrive"
      // question needs to see them, not just the platform's conclusion.
      for (const event of payment.events) {
        events.push({
          id: `payment-event-${event.id}`,
          at: event.receivedAt,
          kind: "payment",
          title: `${event.provider}: ${event.eventType.replace(/_/g, " ")}`,
          detail: null,
          amountMinor: null,
          status: event.eventType,
          actor: null,
        });
      }
    }

    for (const job of customer.technicianJobs) {
      events.push({
        id: `work-order-${job.id}`,
        at: job.createdAt,
        kind: "service",
        title: `Work order ${job.reference} — ${job.kind}`,
        detail: job.completedAt ? "Completed" : null,
        amountMinor: null,
        status: job.status,
        actor: null,
      });
    }

    for (const session of sessions) {
      events.push({
        id: `session-${session.id}`,
        at: session.startedAt,
        kind: "network",
        title: `${session.accessType} session`,
        detail: session.ipAddress ?? session.macAddress ?? null,
        amountMinor: null,
        status: session.endedAt ? "closed" : "live",
        actor: null,
      });
    }

    for (const notification of notifications) {
      events.push({
        id: `notification-${notification.id}`,
        at: notification.sentAt ?? notification.createdAt,
        kind: "message",
        title: `${notification.kind.replace(/_/g, " ")} (${notification.channel})`,
        detail: notification.body,
        amountMinor: null,
        status: notification.status,
        actor: null,
      });
    }

    for (const row of auditRows) {
      events.push({
        id: `audit-${row.id}`,
        at: row.createdAt,
        kind:
          row.action === NOTE_ACTION
            ? "note"
            : row.entity === "customer"
              ? "account"
              : "service",
        title: auditTitle(row.action),
        detail: auditDetail(row.after),
        amountMinor: null,
        status: null,
        actor: row.actorIdentity?.fullName ?? (row.actorStaffId || row.actorRole ? "Former staff member" : row.action === "account.deleted" ? "Former account" : null),
      });
    }

    // The newest first. An operator reading a customer's history is almost
    // always reading it because something happened recently, and the recent
    // thing should not be at the bottom of a scroll.
    events.sort((a, b) => b.at.getTime() - a.at.getTime());

    const paidMinor = customer.paymentIntents
      .filter((p) => p.status === "success")
      .reduce((sum, p) => sum + p.amountMinor, 0n);

    // What they still owe.
    //
    // An invoice less what has been paid against it, and only for the
    // invoices that are still live. A void invoice is not owed and a paid
    // one is not outstanding, and counting either would put a number on the
    // screen that is not money the customer owes.
    const outstandingMinor = customer.invoices
      .filter((invoice) => invoice.status !== "void" && invoice.status !== "paid")
      .reduce(
        (sum, invoice) => sum + (invoice.totalMinor - invoice.amountPaidMinor),
        0n,
      );

    return {
      customer: {
        id: customer.id,
        accountNumber: customer.accountNumber,
        fullName: customer.fullName,
        phone: customer.phone,
        email: customer.email,
        location: customer.location,
        status: customer.status,
        createdAt: customer.createdAt,
      },
      events,
      stats: {
        subscriptions: customer.subscriptions.length,
        activeSubscriptions: customer.subscriptions.filter(
          (s) => s.status === "active" || s.status === "grace",
        ).length,
        openTickets: customer.tickets.filter(
          (t) => t.status !== "resolved" && t.status !== "closed",
        ).length,
        paidMinor,
        outstandingMinor,
        creditBalanceMinor: customer.creditBalanceMinor,
        sessions: sessionTotals._count._all,
        bytesIn: sessionTotals._sum.bytesIn ?? 0n,
        bytesOut: sessionTotals._sum.bytesOut ?? 0n,
        lastSessionAt: sessionTotals._max.startedAt ?? null,
        workOrders: customer.technicianJobs.length,
      },
    };
  });
}

/**
 * The audit action a note is written under.
 *
 * Exported because both the writer and the reader have to agree on it, and
 * two string literals that look the same but are not the same are the kind
 * of bug that only shows up as a timeline with no notes on it.
 */
export const NOTE_ACTION = "customer.note_added";

/**
 * A readable title for an audit action.
 *
 * The actions are dotted verb phrases — "subscription.plan_changed" — which
 * are precise for a log and unreadable for a person. The last segment is
 * the verb, and that is what a timeline line should lead with.
 */
export function auditTitle(action: string): string {
  const verb = action.split(".").pop() ?? action;
  const words = verb.replace(/_/g, " ").trim();
  if (!words) return action;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The useful half of an audit payload, as a sentence.
 *
 * The payloads are JSON documents whose shape differs per entity, so there
 * is no typed diff to read. These are the keys that carry the meaning on
 * almost every action, in the order they matter; anything else is a JSON
 * blob that says less than the action name does.
 */
export function auditDetail(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;

  const note = record.note;
  if (typeof note === "string" && note.trim()) return note.trim();

  const reason = record.reason;
  if (typeof reason === "string" && reason.trim()) {
    return reason.replace(/_/g, " ");
  }

  const parts: string[] = [];
  for (const key of ["accountNumber", "planName", "status", "days", "isStaff"]) {
    const value = record[key];
    if (value === undefined || value === null) continue;
    if (typeof value === "boolean") {
      parts.push(`${key}: ${value ? "yes" : "no"}`);
      continue;
    }
    parts.push(`${key}: ${String(value)}`);
  }

  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * A payment's status, as a line a person reads.
 */
function paymentLabel(status: string): string {
  switch (status) {
    case "success":
      return "Payment received";
    case "pending":
      return "Payment pending";
    case "initiated":
      return "Payment initiated";
    case "failed":
      return "Payment failed";
    case "reversed":
      return "Payment reversed";
    default:
      return `Payment ${status.replace(/_/g, " ")}`;
  }
}
