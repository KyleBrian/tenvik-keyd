/**
 * Deliver a webhook again, by hand.
 *
 * WHY THIS IS NOT "SET THE FLAG AND WAIT"
 *
 * A failed delivery is retried by the job runner, with its own backoff,
 * and the runner gives up after five attempts. But an operator who has just
 * fixed their receiver does not want to wait for the backoff to run out —
 * they want to know now whether the fix worked. So this route calls the
 * same delivery function the worker calls, on the same row, with the same
 * signature.
 *
 * WHY THE DELIVERY IS NOT DUPLICATED
 *
 * The delivery row is the record, and a redelivery writes to the SAME row:
 * another attempt, another response code, one more line in the history. A
 * new row would be a second event with a second id, and the receiver would
 * have to be idempotent for no reason — the platform already knows which
 * delivery this is.
 */

import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { deliverWebhook } from "@/lib/webhooks";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const auth = await apiPermission("manageSettings");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  const tenantId = auth.session.tenantId;

  const delivery = await withTenant(tenantId, (tx) =>
    tx.webhookDelivery.findFirst({
      where: { id, tenantId },
      select: { id: true, event: true, status: true, attempts: true },
    }),
  );

  if (!delivery) return json({ error: "No such delivery." }, { status: 404 });

  if (delivery.status === "delivered") {
    return json(
      { error: "That delivery already went through." },
      { status: 400 },
    );
  }

  const outcome = await deliverWebhook(delivery.id, tenantId);

  await audit(
    auditContext(auth.session, request),
    "webhook.redelivered",
    "webhook_delivery",
    delivery.id,
    {
      before: { status: delivery.status, attempts: delivery.attempts },
      after: {
        ok: outcome.ok,
        status: outcome.ok ? "delivered" : "failed",
        statusCode: outcome.status ?? null,
        error: outcome.error ?? null,
      },
    },
  );

  return json({
    ok: outcome.ok,
    id: delivery.id,
    event: delivery.event,
    status: outcome.ok ? "delivered" : "failed",
    responseCode: outcome.status ?? null,
    detail: outcome.ok
      ? `The ${delivery.event} event was delivered again.`
      : `The ${delivery.event} event failed again: ${outcome.error ?? "the receiver did not answer"}`,
  });
}
