/**
 * Webhook delivery.
 *
 * WHY THIS EXISTS
 *
 * `webhook_endpoints` and `webhook_deliveries` have been in the schema since
 * the first migration with nothing writing to them. Every integration a
 * serious ISP wants — their own dashboard, a finance system, an SMS reseller,
 * Zapier — needs to know when something happened, and without this they all
 * become polling loops against an API that did not exist either.
 *
 * THE SIGNATURE
 *
 *   X-Tenvik-Signature: t=1731249600,v1=<hex hmac-sha256>
 *
 * where the signed string is `"<t>.<raw body>"`. The timestamp is inside the
 * signed material, not merely alongside it, so a receiver can reject an old
 * delivery and an attacker cannot replay one by changing the clock. This is
 * deliberately the shape Stripe and GitHub use: a receiver's engineer has
 * almost certainly implemented it before, and "we invented our own scheme"
 * is a support burden forever.
 *
 * WHY THE SECRET IS ENCRYPTED AND NOT HASHED
 *
 * See migration 0022. An HMAC takes the secret as a key; a hash cannot stand
 * in for it. An endpoint created before signing existed has no recoverable
 * secret (`secretEncrypted` is null) and delivery refuses it rather than
 * sending an unsigned payload — a receiver is right to trust a signature, and
 * sending nothing at all is honest where sending an unsigned body is not.
 *
 * WHY EVERY QUERY HERE IS INSIDE withTenant()
 *
 * Both tables are tenant-scoped and RLS is FORCED on them, so a query outside
 * a tenant context returns nothing and an insert outside one is refused. That
 * is not a nuisance to work around — it is the tenancy design doing its job.
 * The first version of this file used the bare client and got a 500 on the
 * first insert; the fix is to pass the tenant through, not to exempt the
 * tables. `deliverWebhook` therefore takes the tenant as well as the delivery
 * id, and the job payload carries both.
 *
 * THE OUTBOX
 *
 * A delivery row is written in the same transaction as the event, and a job
 * row is written next to it. The queue is a table in the same database, so
 * there is no dual-write and no Redis. A worker that is down does not lose
 * events; it processes them late.
 */

import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { Prisma } from "@prisma/client";
import { withTenant, type TenantClient } from "./db";
import { encryptSecret, decryptSecret, secretContext } from "./crypto";

/**
 * What an endpoint can subscribe to. `*` means everything.
 *
 * THE RULE FOR THIS LIST: an event is here only if something emits it.
 *
 * The first version advertised seven events and emitted one. An operator who
 * subscribed to `invoice.paid` would have configured an endpoint, seen it
 * accepted, and never received anything — with no way to tell that from a
 * delivery that was failing. A silent subscription is worse than an absent
 * one, because absent is a question and silent is a bug report.
 *
 * So the list is short and every entry has a call site:
 *
 *   invoice.created      lib/billing/invoicing.ts, in the billing transaction
 *   payment.received     app/api/payments/stk/callback/route.ts, after commit
 *   subscriber.created   app/api/subscribers/route.ts, in the create transaction
 *   subscriber.suspended lib/worker/handlers/billing.ts, with the status change
 *
 * Add the event here at the same time as the call that emits it, never
 * before.
 */
export const WEBHOOK_EVENTS = [
  "invoice.created",
  "payment.received",
  "subscriber.created",
  "subscriber.suspended",
] as const;

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number] | "*";

/**
 * Retries stop here, and the delivery is marked failed.
 *
 * It is the same number the job runner uses for every job (see
 * app/api/jobs/run/route.ts), and that is deliberate: the runner already owns
 * retry scheduling with a jittered exponential backoff, so this module must
 * not schedule a second one. Two retry systems on one delivery means five
 * attempts each, twenty-five requests to somebody's endpoint, and no single
 * place that knows when it has given up.
 */
export const MAX_ATTEMPTS = 5;

/** The job kind the worker handles. */
export const DELIVERY_JOB = "deliver_webhook";

/**
 * The signature header for a body.
 *
 * Pure and exported, so the exact string a receiver has to compute can be
 * tested without a socket — and so the shape cannot drift between the sender
 * and the documentation.
 */
export function signWebhook(
  secret: string,
  timestampSeconds: number,
  body: string,
): string {
  return `t=${timestampSeconds},v1=${webhookSignatureHex(secret, timestampSeconds, body)}`;
}

/** The hex digest alone, which is the part a receiver compares. */
export function webhookSignatureHex(
  secret: string,
  timestampSeconds: number,
  body: string,
): string {
  return createHmac("sha256", secret)
    .update(`${timestampSeconds}.${body}`, "utf8")
    .digest("hex");
}

/**
 * True when a header is the one this secret produces.
 *
 * It compares the PARSED digest, not the raw header string. The first version
 * rebuilt the canonical header and compared that to the whole header, so a
 * header with the parts in the other order — entirely valid, and the order is
 * not part of the contract — was rejected even though both parts were right.
 */
export function verifyWebhookSignature(
  secret: string,
  header: string,
  body: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300,
): boolean {
  // Reject ambiguous headers instead of allowing different parsers to disagree.
  const fields = header.split(",").map((part) => part.trim());
  if (fields.length !== 2) return false;

  const parsed = new Map<string, string>();
  for (const field of fields) {
    const separator = field.indexOf("=");
    if (separator < 1) return false;
    const name = field.slice(0, separator);
    const value = field.slice(separator + 1);
    if ((name !== "t" && name !== "v1") || !value || parsed.has(name)) return false;
    parsed.set(name, value);
  }

  const timestampText = parsed.get("t");
  const signature = parsed.get("v1");
  if (!timestampText || !/^\d{1,12}$/.test(timestampText)) return false;
  if (!signature || !/^[0-9a-f]{64}$/.test(signature)) return false;

  const timestamp = Number(timestampText);
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return false;
  if (!Number.isSafeInteger(nowSeconds) || !Number.isSafeInteger(toleranceSeconds) || toleranceSeconds < 0) return false;
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;

  const expected = Buffer.from(webhookSignatureHex(secret, timestamp, body), "hex");
  const received = Buffer.from(signature, "hex");
  return expected.length === received.length && timingSafeEqual(expected, received);
}
/** A URL is only accepted if it is HTTPS, or local HTTP outside production. */
export function isAllowedWebhookUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }

  if (url.username || url.password || url.hash) return false;
  if (url.protocol === "https:") return true;

  return (
    process.env.NODE_ENV !== "production" &&
    url.protocol === "http:" &&
    ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)
  );
}

interface ResolvedWebhookTarget {
  url: URL;
  address: string;
  family: number;
}

/** Resolve and reject loopback, private, reserved, and mixed DNS answers. */
export async function resolveWebhookTarget(
  raw: string,
): Promise<ResolvedWebhookTarget | null> {
  if (!isAllowedWebhookUrl(raw)) return null;

  try {
    const url = new URL(raw);
    const hostname = url.hostname.startsWith("[")
      ? url.hostname.slice(1, -1)
      : url.hostname;
    const literalFamily = isIP(hostname);
    const addresses = literalFamily
      ? [{ address: hostname, family: literalFamily }]
      : await dnsLookup(hostname, { all: true, verbatim: true });

    if (addresses.length === 0) return null;

    const localDevelopmentTarget =
      process.env.NODE_ENV !== "production" &&
      url.protocol === "http:" &&
      addresses.every(({ address }) => isLoopbackAddress(address));

    if (
      !localDevelopmentTarget &&
      addresses.some(({ address }) => !isPublicWebhookAddress(address))
    ) {
      return null;
    }

    return {
      url,
      address: addresses[0].address,
      family: addresses[0].family,
    };
  } catch {
    return null;
  }
}

function isLoopbackAddress(address: string): boolean {
  if (isIP(address) === 4) return address.startsWith("127.");
  const normalized = address.toLowerCase();
  return normalized === "::1" || normalized === "0:0:0:0:0:0:0:1";
}

function isPublicWebhookAddress(address: string): boolean {
  const family = isIP(address);

  if (family === 4) {
    const [first, second, third] = address.split(".").map(Number);
    return !(
      first === 0 ||
      first === 10 ||
      first === 127 ||
      first >= 224 ||
      (first === 100 && second >= 64 && second <= 127) ||
      (first === 169 && second === 254) ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168) ||
      (first === 192 && second === 0 && (third === 0 || third === 2)) ||
      (first === 192 && second === 88 && third === 99) ||
      (first === 198 && (second === 18 || second === 19)) ||
      (first === 198 && second === 51 && third === 100) ||
      (first === 203 && second === 0 && third === 113)
    );
  }

  if (family !== 6 || address.includes(".")) return false;

  const normalized = address.toLowerCase();
  const firstGroup = Number.parseInt(normalized.split(":")[0] || "0", 16);
  if (firstGroup < 0x2000 || firstGroup > 0x3fff) return false;

  return ![
    "2001:0:",
    "2001:10:",
    "2001:20:",
    "2001:db8:",
    "2002:",
    "64:ff9b:",
  ].some((prefix) => normalized.startsWith(prefix));
}

function postWebhook(
  target: ResolvedWebhookTarget,
  headers: Record<string, string>,
  body: string,
): Promise<number> {
  const request = target.url.protocol === "https:" ? httpsRequest : httpRequest;

  return new Promise((resolve, reject) => {
    const outgoing = request(
      target.url,
      {
        method: "POST",
        headers,
        agent: false,
        signal: AbortSignal.timeout(15_000),
        lookup: (_hostname, options, callback) => {
          if (options.all) {
            callback(null, [{ address: target.address, family: target.family }]);
          } else {
            callback(null, target.address, target.family);
          }
        },
      },
      (response) => {
        response.resume();
        response.once("end", () => resolve(response.statusCode ?? 0));
        response.once("error", reject);
      },
    );

    outgoing.once("error", reject);
    outgoing.end(body);
  });
}

/** Should this endpoint receive this event? */
export function endpointWants(events: string[], event: string): boolean {
  return events.includes("*") || events.includes(event);
}

/**
 * Register an endpoint and return its signing secret, once.
 *
 * The secret is generated here, encrypted for storage, and hashed for the
 * console. Nothing can recover it after this call — which is why the caller
 * has to show it to the operator now.
 */
export async function createWebhookEndpoint(params: {
  tenantId: string;
  url: string;
  events: string[];
}): Promise<{ id: string; secret: string }> {
  const secret = `whsec_${randomBytes(24).toString("hex")}`;

  const created = await withTenant(params.tenantId, (tx) =>
    tx.webhookEndpoint.create({
      data: {
        tenantId: params.tenantId,
        url: params.url,
        events: params.events,
        secretHash: createHash("sha256").update(secret, "utf8").digest("hex"),
        secretEncrypted: encryptSecret(secret, {
          context: secretContext(params.tenantId, "webhook_secret"),
        }),
      },
      select: { id: true },
    }),
  );

  return { id: created.id, secret };
}

/**
 * Record an event inside a transaction the caller already owns.
 *
 * THIS IS THE PREFERRED FORM, AND THE REASON IS ATOMICITY
 *
 * Most of the events worth emitting are caused by something that happens
 * inside a transaction: an invoice is written, a subscriber is created, a
 * plan is changed. Emitting from outside that transaction means two commits
 * that can disagree — the invoice exists and the webhook does not, or worse,
 * the webhook fires for an invoice that then rolls back.
 *
 * So the delivery rows and their job rows are written in the SAME
 * transaction as the fact that caused them. Either both are committed or
 * neither is. The job queue is a table in this database, which is what makes
 * that possible without a dual write.
 *
 * It returns how many deliveries were created. It does not throw: a failure
 * to notify must not roll back a payment, so a broken endpoint row is logged
 * and skipped.
 */
export async function emitEventInTx(
  tx: TenantClient,
  tenantId: string,
  event: WebhookEvent | string,
  payload: Record<string, unknown>,
): Promise<number> {
  /*
   * It swallows its own failures, and that is not laziness.
   *
   * This runs inside somebody else's transaction — the one writing the
   * invoice, or the customer. If a webhook problem could throw here, it would
   * roll back the invoice. An operator would then find that their billing run
   * fails because one endpoint row is malformed, which is a catastrophic
   * trade: the money is the point, and the notification is the courtesy.
   *
   * So a failure to queue a delivery is logged and the caller carries on.
   */
  try {
    const endpoints = await tx.webhookEndpoint.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, events: true },
    });

    const interested = endpoints.filter((endpoint) =>
      endpointWants(endpoint.events, event),
    );
    if (interested.length === 0) return 0;

    let created = 0;
    for (const endpoint of interested) {
      const body = {
        ...payload,
        event,
        deliveredAt: new Date().toISOString(),
      } as unknown as Prisma.InputJsonValue;

      const delivery = await tx.webhookDelivery.create({
        data: {
          tenantId,
          endpointId: endpoint.id,
          event,
          payload: body,
          status: "pending",
        },
        select: { id: true },
      });

      // `skipDuplicates` on the idempotency key means a re-emit of the same
      // delivery cannot enqueue it twice.
      await tx.jobQueue.createMany({
        data: [
          {
            tenantId,
            kind: DELIVERY_JOB,
            payload: { deliveryId: delivery.id, tenantId } as Prisma.InputJsonValue,
            idempotencyKey: `webhook:${delivery.id}`,
          },
        ],
        skipDuplicates: true,
      });

      created += 1;
    }

    return created;
  } catch (error) {
    console.error(
      `[webhooks] could not queue ${event}`,
      error instanceof Error ? error.message : error,
    );
    return 0;
  }
}

/**
 * Record an event from outside a transaction.
 *
 * For callers that are not already in one — a callback handler that has
 * committed its own work, for instance. Everywhere a transaction is
 * available, prefer `emitEventInTx`.
 *
 * It never throws. A failure to notify must not fail the thing that
 * happened — the money moving is the fact and the webhook is the courtesy.
 */
export async function emitEvent(
  tenantId: string,
  event: WebhookEvent | string,
  payload: Record<string, unknown>,
): Promise<number> {
  try {
    return await withTenant(tenantId, (tx) =>
      emitEventInTx(tx, tenantId, event, payload),
    );
  } catch (error) {
    console.error(
      `[webhooks] could not emit ${event}`,
      error instanceof Error ? error.message : error,
    );
    return 0;
  }
}

export interface DeliveryOutcome {
  ok: boolean;
  status?: number;
  error?: string;
  /** True when the job runner should try again. */
  retry?: boolean;
}

/**
 * Deliver one queued delivery.
 *
 * Called by the worker, which already knows the tenant — both tables are
 * RLS-forced, so the read has to happen inside that tenant's context.
 * Everything else it needs is on the delivery row, so a retry after a crash
 * is the same call as the first attempt.
 */
export async function deliverWebhook(
  deliveryId: string,
  tenantId: string,
): Promise<DeliveryOutcome> {
  return withTenant(tenantId, async (tx) => {
    const delivery = await tx.webhookDelivery.findUnique({
      where: { id: deliveryId },
      select: {
        id: true,
        tenantId: true,
        event: true,
        payload: true,
        attempts: true,
        status: true,
        endpoint: {
          select: { id: true, url: true, isActive: true, secretEncrypted: true },
        },
      },
    });

    if (!delivery) return { ok: false, error: "no such delivery" };
    if (delivery.status === "delivered") return { ok: true };

    if (!delivery.endpoint.isActive) {
      await tx.webhookDelivery.update({
        where: { id: delivery.id },
        data: { status: "failed", error: "the endpoint is disabled" },
      });
      return { ok: false, error: "the endpoint is disabled", retry: false };
    }

    if (!delivery.endpoint.secretEncrypted) {
      // Created before signing existed. Refuse rather than send unsigned.
      const error =
        "this endpoint has no signing secret — recreate it to enable signed delivery";
      await tx.webhookDelivery.update({
        where: { id: delivery.id },
        data: { status: "failed", error },
      });
      return { ok: false, error, retry: false };
    }

    const secret = decryptSecret(delivery.endpoint.secretEncrypted, {
      context: secretContext(delivery.tenantId, "webhook_secret"),
    });

    const body = JSON.stringify(delivery.payload);
    const timestamp = Math.floor(Date.now() / 1000);
    const attempts = delivery.attempts + 1;

    try {
      const target = await resolveWebhookTarget(delivery.endpoint.url);
      if (!target) {
        return await fail({
          tx,
          deliveryId: delivery.id,
          attempts,
          error: "the endpoint must resolve to a public address and use HTTPS",
          retryable: false,
        });
      }

      const responseCode = await postWebhook(
        target,
        {
          "content-type": "application/json",
          "user-agent": "Tenvik-Webhooks/1",
          "x-tenvik-event": delivery.event,
          "x-tenvik-delivery": delivery.id,
          "x-tenvik-signature": signWebhook(secret, timestamp, body),
        },
        body,
      );

      if (responseCode >= 200 && responseCode < 300) {
        await tx.webhookDelivery.update({
          where: { id: delivery.id },
          data: {
            status: "delivered",
            attempts,
            responseCode,
            error: null,
          },
        });
        return { ok: true, status: responseCode };
      }

      // A 4xx other than 429 will not become a 2xx by trying again.
      const retryable = responseCode >= 500 || responseCode === 429;
      return await fail({
        tx,
        deliveryId: delivery.id,
        attempts,
        responseCode,
        error: `the receiver answered ${responseCode}`,
        retryable,
      });
    } catch (error) {
      return await fail({
        tx,
        deliveryId: delivery.id,
        attempts,
        error: error instanceof Error ? error.message : String(error),
        retryable: true,
      });
    }
  });
}

/**
 * Record a failed attempt.
 *
 * It does NOT schedule the retry: the job runner does that, with its own
 * backoff, and `retry` tells it whether this attempt was worth repeating. All
 * this writes is what happened, so the console can show an operator why their
 * endpoint is not receiving anything.
 */
async function fail(params: {
  tx: TenantClient;
  deliveryId: string;
  attempts: number;
  error: string;
  responseCode?: number;
  retryable: boolean;
}): Promise<DeliveryOutcome> {
  const retry = params.retryable && params.attempts < MAX_ATTEMPTS;

  await params.tx.webhookDelivery.update({
    where: { id: params.deliveryId },
    data: {
      status: retry ? "pending" : "failed",
      attempts: params.attempts,
      responseCode: params.responseCode ?? null,
      error: params.error,
    },
  });

  return {
    ok: false,
    status: params.responseCode,
    error: params.error,
    retry,
  };
}
