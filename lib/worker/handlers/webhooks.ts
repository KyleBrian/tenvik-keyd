/**
 * The webhook delivery job.
 *
 * WHY IT IS THIS SMALL
 *
 * The runner already owns the parts that are hard to get right — claiming a
 * job under a lock, counting attempts, exponential backoff with jitter,
 * giving up after five. This handler's only job is to deliver one row and say
 * whether another attempt is worth making.
 *
 * A handler that also scheduled its own retries would give a receiver
 * twenty-five requests for one event and two places that each believe they
 * know when to stop.
 */
import { registerJobHandler } from "@/lib/worker/registry";
import type { JobContext, JobResult } from "@/lib/worker/types";
import { deliverWebhook } from "@/lib/webhooks";

registerJobHandler("deliver_webhook", async (ctx: JobContext): Promise<JobResult> => {
  const deliveryId = typeof ctx.payload.deliveryId === "string" ? ctx.payload.deliveryId : "";
  if (!deliveryId) {
    return { ok: false, detail: "the job payload has no deliveryId" };
  }

  // The tenant comes from the job, not from the delivery: both webhook tables
  // are RLS-forced, so the row cannot be read without a tenant context, and
  // the context has to come from the job the runner already scoped.
  const outcome = await deliverWebhook(deliveryId, ctx.tenantId);

  if (outcome.ok) {
    return { ok: true, detail: `delivered (${outcome.status ?? "no status"})` };
  }

  // `retry: false` means the request will never succeed — a 4xx that is not
  // 429, a disabled endpoint, or an exhausted attempt count. Re-running those
  // is five identical requests to a receiver that has already said no.
  if (outcome.retry === false) {
    return { ok: false, detail: outcome.error ?? "delivery refused" };
  }

  return { ok: false, detail: outcome.error ?? "delivery failed" };
});
