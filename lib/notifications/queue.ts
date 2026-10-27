/**
 * Queueing a customer notification.
 *
 * The templates own the wording of a message, so this is the only place a
 * notification body is built. A caller says what happened — the kind and the
 * facts — and the body is rendered from the template, so two different
 * screens can never send two slightly different dunning notices.
 *
 * The row is written in the `queued` state, which is what the dispatcher
 * looks for. Nothing is sent here: the dispatcher decides when, and the
 * provider decides how.
 */

import { withTenant } from "@/lib/db";
import {
  renderTemplate,
  type NotificationKind,
  type TemplateContext,
} from "./templates";
import type { NotificationChannel } from "./types";

/** The row a queued notification becomes. */
export interface QueuedNotification {
  id: string;
  tenantId: string;
  kind: string;
  channel: string;
  recipient: string;
  body: string;
  status: string;
}

/**
 * Where the row is written.
 *
 * The seam exists so the queueing can be tested without a database. The
 * application uses the Prisma writer, which goes through withTenant().
 */
export interface NotificationWriter {
  insert(params: {
    tenantId: string;
    kind: string;
    channel: string;
    recipient: string;
    body: string;
    status: string;
  }): Promise<{ id: string }>;
}

/** The writer the application uses. */
export const prismaNotificationWriter: NotificationWriter = {
  async insert(params) {
    return withTenant(params.tenantId, async (tx) =>
      tx.notification.create({
        data: {
          tenantId: params.tenantId,
          kind: params.kind,
          channel: params.channel,
          recipient: params.recipient,
          body: params.body,
          status: params.status,
        },
        select: { id: true },
      }),
    );
  },
};

export interface QueueNotificationParams {
  /** The tenant the message belongs to. */
  tenantId: string;
  /** Which message it is. */
  kind: NotificationKind;
  /** How it reaches the handset. */
  channel: NotificationChannel;
  /** The handset. */
  recipient: string;
  /** The facts the template renders. */
  context: TemplateContext;
}

/**
 * Render the message and queue it for the dispatcher.
 *
 * Returns the id of the new row, which is the unit of work the dispatcher
 * will send and retry.
 */
export async function queueNotification(
  params: QueueNotificationParams,
  writer: NotificationWriter = prismaNotificationWriter,
): Promise<{ id: string }> {
  const body = renderTemplate(params.context);

  return writer.insert({
    tenantId: params.tenantId,
    kind: params.kind,
    channel: params.channel,
    recipient: params.recipient,
    body,
    status: "queued",
  });
}
