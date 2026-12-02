/**
 * Notification job handler.
 *
 * One job, `dispatch_notifications`, which hands everything that is queued
 * for a tenant to the dispatcher. The job itself is thin on purpose: the
 * dispatcher owns the rules about what is sent, what is retried and what is
 * given up on, and those rules are worth testing without a job queue in the
 * way.
 *
 * The handler is registered at import time, which is the contract the
 * registry expects. Whoever runs the queue has to import this module — the
 * registry only knows about a handler that has been loaded.
 */

import { registerJobHandler } from "@/lib/worker/registry";
import type { JobContext, JobResult } from "@/lib/worker/types";
import {
  dispatchNotifications,
  type DispatchSummary,
  type NotificationStore,
} from "@/lib/notifications/dispatcher";
import { createPrimaryNotificationSender } from "@/lib/notifications/providers/primary";
import type { NotificationSender } from "@/lib/notifications/types";

export const DISPATCH_NOTIFICATIONS_JOB = "dispatch_notifications";

export interface DispatchNotificationsOptions {
  /** The provider. Defaults to Mobile Sasa for SMS; Africa's Talking remains the WhatsApp provider. */
  sender?: NotificationSender;
  /** Where the rows live. Defaults to the database. */
  store?: NotificationStore;
  /** How many rows one pass looks at. */
  limit?: number;
  /** How many times a row may be sent. */
  maxAttempts?: number;
}

/**
 * Send the notifications that are waiting to go out.
 *
 * A provider that is not configured is an error rather than a quiet no-op.
 * The queue records the error and tries again later, and the operator sees
 * why nothing was sent instead of a job that claims it handled everything.
 */
export async function dispatchNotificationsJob(
  ctx: JobContext,
  options: DispatchNotificationsOptions = {},
): Promise<JobResult> {
  const sender = options.sender ?? createPrimaryNotificationSender();

  const summary: DispatchSummary = await dispatchNotifications({
    tenantId: ctx.tenantId,
    sender,
    ...(options.store ? { store: options.store } : {}),
    ...(options.limit !== undefined ? { limit: options.limit } : {}),
    ...(options.maxAttempts !== undefined
      ? { maxAttempts: options.maxAttempts }
      : {}),
  });

  const detail =
    `dispatch_notifications: ${summary.sent} sent, ${summary.failed} failed, ` +
    `${summary.skipped} skipped, ${summary.retried} retried, ` +
    `${summary.uncertain} uncertain, ` +
    `of ${summary.scanned} notification(s) considered.`;
  const configurationDetail = summary.configurationErrors.length
    ? ` Configuration issues: ${summary.configurationErrors.join("; ")}`
    : "";

  return {
    ok: summary.failed === 0 && summary.uncertain === 0 && summary.configurationErrors.length === 0,
    detail: detail + configurationDetail,
  };
}

registerJobHandler(DISPATCH_NOTIFICATIONS_JOB, dispatchNotificationsJob);
