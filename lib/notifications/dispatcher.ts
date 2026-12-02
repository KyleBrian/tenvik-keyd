/**
 * The notification dispatcher.
 *
 * It decides what to send and when; the provider decides how the message
 * reaches the handset. Everything about Africa's Talking lives in
 * `providers/africas-talking.ts` and nothing about Africa's Talking lives
 * here, which is what makes the dispatcher testable without a network.
 *
 * The notification row is the unit of work. Its id is what stops a message
 * going out twice: a row is claimed with a compare-and-swap before it is
 * sent, and a row that has been sent is never picked up again.
 *
 * The notifications table has no attempt counter, so the attempt is recorded
 * in the row's own `error` column while the message is still in flight:
 *
 *     attempt 2 of 3 | claimed at 2026-03-12T09:15:00.000Z | <provider error>
 *
 * It is a little more than a free-text column should have to carry, but the
 * schema is fixed and the alternative — an attempt counter that lives only
 * in memory — cannot tell the difference between a row that has been tried
 * twice and a row that has been tried once. Without it a message that keeps
 * failing is retried for ever.
 *
 * When the last attempt fails the row is marked `failed` and the provider's
 * own error is stored verbatim, because that is the text an operator reads
 * when they ask why the customer did not get the message.
 */

import { withTenant } from "@/lib/db";
import type { NotificationChannel, NotificationSender } from "./types";

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

/** A row of the notifications table, as the dispatcher needs it. */
export interface NotificationRow {
  id: string;
  tenantId: string;
  kind: string;
  channel: string;
  recipient: string;
  body: string;
  status: string;
  providerRef: string | null;
  error: string | null;
  sentAt: Date | null;
  createdAt: Date;
}

/** The statuses the dispatcher understands. */
export const NOTIFICATION_STATUS = {
  /** Waiting to be sent. */
  queued: "queued",
  /** Claimed by a dispatcher and on its way to the provider. */
  sending: "sending",
  /** The provider accepted it. */
  sent: "sent",
  /** The last attempt failed. Terminal. */
  failed: "failed",
  /** Provider may have accepted the message; reconcile before retrying. */
  unknown: "unknown",
} as const;

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

/**
 * Where the dispatcher reads and writes notification rows.
 *
 * The Prisma implementation is the one the application uses. The interface
 * exists so the dispatch logic can be tested without a database: the test
 * suite has no network and no Postgres, and a test that needs a live
 * database is a test nobody runs.
 */
export interface NotificationStore {
  /**
   * Rows that might be sent now.
   *
   * Queued rows always come back. Rows that are `sending` come back too, so
   * that the dispatcher can decide whether the claim that holds them has
   * gone stale.
   */
  ready(params: {
    tenantId: string;
    limit: number;
    ids?: string[];
  }): Promise<NotificationRow[]>;

  /**
   * Take ownership of a row.
   *
   * Returns false when somebody else already has it. The check and the
   * update happen in one statement, so two dispatchers racing for the same
   * row cannot both win.
   */
  claim(params: {
    tenantId: string;
    row: NotificationRow;
    attempt: number;
    limit: number;
    claimedAt: Date;
  }): Promise<boolean>;

  /** Record a failed attempt while the row is still held. */
  noteAttempt(params: {
    tenantId: string;
    id: string;
    error: string;
  }): Promise<void>;

  /** Mark the row delivered. */
  markSent(params: {
    tenantId: string;
    id: string;
    providerRef: string;
    sentAt: Date;
  }): Promise<void>;

  /** Mark a row whose provider outcome is unknown; never retry it automatically. */
  markUnknown?(params: {
    tenantId: string;
    id: string;
    error: string;
  }): Promise<void>;

  /** Mark the row permanently failed. */
  markFailed(params: {
    tenantId: string;
    id: string;
    error: string;
  }): Promise<void>;
}

/** The store the application uses. Every access goes through withTenant(). */
export function createPrismaNotificationStore(): NotificationStore {
  return {
    async ready({ tenantId, limit, ids }) {
      return withTenant(tenantId, async (tx) => {
        const queued = await tx.notification.findMany({
          where: {
            tenantId,
            status: NOTIFICATION_STATUS.queued,
            ...(ids ? { id: { in: ids } } : {}),
          },
          orderBy: { createdAt: "asc" },
          take: limit,
        });

        const inFlight = await tx.notification.findMany({
          where: {
            tenantId,
            status: NOTIFICATION_STATUS.sending,
            ...(ids ? { id: { in: ids } } : {}),
          },
          orderBy: { createdAt: "asc" },
          take: limit,
        });

        return [...queued, ...inFlight].map(toRow);
      });
    },

    async claim({ tenantId, row, attempt, limit, claimedAt }) {
      return withTenant(tenantId, async (tx) => {
        const updated = await tx.notification.updateMany({
          // The status and the error are the compare part of the
          // compare-and-swap. If another dispatcher has already claimed the
          // row, one of them no longer matches and the count is zero.
          where: {
            id: row.id,
            tenantId,
            status: row.status,
            error: row.error,
          },
          data: {
            status: NOTIFICATION_STATUS.sending,
            error: attemptMessage(attempt, limit, claimedAt, "sending"),
          },
        });

        return updated.count === 1;
      });
    },

    async noteAttempt({ tenantId, id, error }) {
      await withTenant(tenantId, async (tx) => {
        await tx.notification.updateMany({
          where: { id, tenantId },
          data: { error },
        });
      });
    },

    async markSent({ tenantId, id, providerRef, sentAt }) {
      await withTenant(tenantId, async (tx) => {
        await tx.notification.updateMany({
          where: { id, tenantId },
          data: {
            status: NOTIFICATION_STATUS.sent,
            providerRef,
            sentAt,
            error: null,
          },
        });
      });
    },

    async markUnknown({ tenantId, id, error }) {
      await withTenant(tenantId, async (tx) => {
        await tx.notification.updateMany({
          // A fast delivery report can confirm acceptance before the original
          // send request times out. Never downgrade that confirmed state.
          where: { id, tenantId, status: NOTIFICATION_STATUS.sending },
          data: {
            status: "unknown",
            error,
          },
        });
      });
    },

    async markFailed({ tenantId, id, error }) {
      await withTenant(tenantId, async (tx) => {
        await tx.notification.updateMany({
          where: { id, tenantId },
          data: {
            status: NOTIFICATION_STATUS.failed,
            error,
          },
        });
      });
    },
  };
}

function toRow(row: {
  id: string;
  tenantId: string;
  kind: string;
  channel: string;
  recipient: string;
  body: string;
  status: string;
  providerRef: string | null;
  error: string | null;
  sentAt: Date | null;
  createdAt: Date;
}): NotificationRow {
  return {
    id: row.id,
    tenantId: row.tenantId,
    kind: row.kind,
    channel: row.channel,
    recipient: row.recipient,
    body: row.body,
    status: row.status,
    providerRef: row.providerRef,
    error: row.error,
    sentAt: row.sentAt,
    createdAt: row.createdAt,
  };
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/** How many rows one pass looks at. */
export const DEFAULT_BATCH_SIZE = 50;

/**
 * How many times a single notification row may be sent.
 *
 * Three is enough to ride out a provider that is briefly unwell and not
 * enough to hammer a provider that is down. The bound is per row, not per
 * run: a row that has used its attempts is failed and never picked up
 * again.
 */
export const DEFAULT_MAX_ATTEMPTS = 3;

/** How long to wait between two attempts at the same row. */
export const DEFAULT_RETRY_DELAY_MS = 250;

/**
 * How long a claim may be held before another dispatcher may take it.
 *
 * A dispatcher that dies mid-send leaves a row in `sending` for ever unless
 * somebody reclaims it. Five minutes is far longer than any single HTTP
 * call takes, so a live dispatcher is never displaced.
 */
export const DEFAULT_STALE_CLAIM_MS = 5 * 60 * 1000;

export interface DispatchOptions {
  /** The tenant whose notifications are being sent. */
  tenantId: string;
  /** The provider that actually talks to the handset. */
  sender: NotificationSender;
  /** Where the rows are read from and written to. */
  store?: NotificationStore;
  /** How many rows one pass looks at. */
  limit?: number;
  /** How many times a row may be sent. */
  maxAttempts?: number;
  /** How long to wait between two attempts. Zero in tests. */
  retryDelayMs?: number;
  /** How long a claim may be held before it may be taken over. */
  staleClaimMs?: number;
  /** The clock. Injected so the tests are not at the mercy of the wall clock. */
  now?: () => Date;
  /** Only these notification ids, when given. */
  ids?: string[];
}

export interface DispatchSummary {
  /** Rows considered. */
  scanned: number;
  /** Rows the provider accepted. */
  sent: number;
  /** Rows that ran out of attempts. */
  failed: number;
  /** Rows another dispatcher had already taken. */
  skipped: number;
  /** Send attempts that failed and were tried again. */
  retried: number;
  /** Requests with an ambiguous provider outcome; never retried automatically. */
  uncertain: number;
  /** Provider configuration errors that left rows queued for a later run. */
  configurationErrors: string[];
}

/**
 * Send everything that is queued for a tenant.
 *
 * One row at a time, each one claimed before it is sent, so the same
 * message is never sent twice. A row that fails is tried again up to the
 * attempt limit and then failed for good, with the provider's own error.
 */
export async function dispatchNotifications(
  options: DispatchOptions,
): Promise<DispatchSummary> {
  const store = options.store ?? createPrismaNotificationStore();
  const now = options.now ?? (() => new Date());
  const limit = options.limit ?? DEFAULT_BATCH_SIZE;
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const staleClaimMs = options.staleClaimMs ?? DEFAULT_STALE_CLAIM_MS;
  const tenantId = options.tenantId;

  const summary: DispatchSummary = {
    scanned: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    retried: 0,
    uncertain: 0,
    configurationErrors: [],
  };

  const candidates = await store.ready({ tenantId, limit, ids: options.ids });

  for (const row of candidates) {
    if (row.status === NOTIFICATION_STATUS.sending) {
      // Somebody is holding this row. Only take it over if the claim has
      // gone stale, which means the dispatcher that held it is gone.
      if (!isStale(row, now(), staleClaimMs)) {
        summary.skipped++;
        continue;
      }
    }

    summary.scanned++;

    const state = parseAttemptState(row.error);
    const attempt = (state?.attempt ?? 0) + 1;

    if (attempt > maxAttempts) {
      // The row has already had every attempt it is allowed. A crash
      // between the last failure and the write is the only way to get here.
      await store.markFailed({
        tenantId,
        id: row.id,
        error:
          state?.detail ||
          "the message was not delivered and no further attempts are allowed",
      });
      summary.failed++;
      continue;
    }

    const channel = row.channel as NotificationChannel;
    if (channel === "sms" || channel === "whatsapp") {
      // Resolve provider credentials before claiming the row. A missing
      // secret is an operator/configuration problem, not a failed delivery;
      // leaving the row queued allows recovery once configuration is fixed.
      try {
        await options.sender.prepare?.({
          tenantId: row.tenantId,
          kind: row.kind,
          channel,
          recipient: row.recipient,
          body: row.body,
          trackingId: row.id,
        });
      } catch (error) {
        // A row-specific configuration problem must not block unrelated
        // notifications in this batch. Leave this row queued and report it
        // in the dispatch summary for operator visibility.
        summary.configurationErrors.push(
          `${row.id} (${row.kind}/${channel}): ${message(error)}`,
        );
        summary.skipped++;
        continue;
      }
    }

    const claimed = await store.claim({
      tenantId,
      row,
      attempt,
      limit: maxAttempts,
      claimedAt: now(),
    });

    if (!claimed) {
      // Another dispatcher got there first.
      summary.skipped++;
      continue;
    }

    if (channel !== "sms" && channel !== "whatsapp") {
      await store.markFailed({
        tenantId,
        id: row.id,
        error: `unsupported notification channel "${row.channel}"`,
      });
      summary.failed++;
      continue;
    }

    for (let current = attempt; current <= maxAttempts; current++) {
      try {
        const result = await options.sender.send({
          tenantId: row.tenantId,
          kind: row.kind,
          channel,
          recipient: row.recipient,
          body: row.body,
          trackingId: row.id,
        });

        await store.markSent({
          tenantId,
          id: row.id,
          providerRef: result.providerRef,
          sentAt: now(),
        });
        summary.sent++;
        break;
      } catch (error) {
        const text = message(error);

        if (hasUnknownDeliveryOutcome(error)) {
          if (store.markUnknown) {
            await store.markUnknown({ tenantId, id: row.id, error: text });
          } else {
            // Test/custom stores without the extension still must not resend
            // a request that may already have been accepted by the provider.
            await store.markFailed({
              tenantId,
              id: row.id,
              error: `Delivery outcome unknown; reconcile before retrying. ${text}`,
            });
          }
          summary.uncertain++;
          break;
        }

        if (current >= maxAttempts) {
          // The last attempt. The provider's own error is what the operator
          // needs to see, so it is stored verbatim.
          await store.markFailed({ tenantId, id: row.id, error: text });
          summary.failed++;
          break;
        }

        await store.noteAttempt({
          tenantId,
          id: row.id,
          error: attemptMessage(current, maxAttempts, now(), text),
        });
        summary.retried++;

        if (retryDelayMs > 0) await sleep(retryDelayMs * current);
      }
    }
  }

  return summary;
}

// ---------------------------------------------------------------------------
// Attempt bookkeeping
// ---------------------------------------------------------------------------

export interface AttemptState {
  /** How many attempts have been made. */
  attempt: number;
  /** How many attempts are allowed in total. */
  limit: number;
  /** When the row was claimed. */
  claimedAt: Date | null;
  /** Whatever the provider last said. */
  detail: string;
}

const ATTEMPT_PATTERN =
  /^attempt (\d+) of (\d+) \| claimed at ([^|]*) \| ([\s\S]*)$/;

/** The bookkeeping string written into a row's `error` column. */
export function attemptMessage(
  attempt: number,
  limit: number,
  claimedAt: Date,
  detail: string,
): string {
  return `attempt ${attempt} of ${limit} | claimed at ${claimedAt.toISOString()} | ${detail}`;
}

/** Read the bookkeeping back out of a row's `error` column. */
export function parseAttemptState(error: string | null): AttemptState | null {
  if (!error) return null;

  const match = ATTEMPT_PATTERN.exec(error);
  if (!match) return null;

  const claimed = match[3] ? new Date(match[3]) : null;

  return {
    attempt: Number.parseInt(match[1]!, 10),
    limit: Number.parseInt(match[2]!, 10),
    claimedAt: claimed && !Number.isNaN(claimed.getTime()) ? claimed : null,
    detail: match[4] ?? "",
  };
}

/** Is a claim old enough for another dispatcher to take the row over? */
function isStale(row: NotificationRow, now: Date, staleClaimMs: number): boolean {
  const state = parseAttemptState(row.error);
  if (!state?.claimedAt) return true;
  return now.getTime() - state.claimedAt.getTime() >= staleClaimMs;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function hasUnknownDeliveryOutcome(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "deliveryOutcomeUnknown" in error &&
    (error as { deliveryOutcomeUnknown?: unknown }).deliveryOutcomeUnknown === true
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
