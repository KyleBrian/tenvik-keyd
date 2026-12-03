/**
 * Billing job handlers.
 *
 * These are the handlers that make the money move: they post to the ledger,
 * they issue the service, and they take it away again. Every handler is
 * registered with the shared registry, so the dispatcher does not need to
 * know what any of them does.
 *
 * Two properties matter more than anything else here.
 *
 * Idempotency. The worker delivers jobs at-least-once, so a handler can be
 * called twice for the same logical work. Posting a payment twice credits
 * the customer twice; the ledger reference and the period key are what stop
 * that.
 *
 * Honesty about the network. Withdrawing access is not the same as telling
 * the database that access was withdrawn. A suspended customer who is still
 * plugged in is still being served, and a "suspended" subscription that the
 * customer never notices is a trial that never ends. So the disconnect is
 * attempted, and when it genuinely cannot be done the failure is recorded
 * rather than swallowed — a handler that cannot do its job says so.
 */

import { randomBytes } from "node:crypto";
import { createSocket } from "node:dgram";
import type { Prisma } from "@prisma/client";
import { registerJobHandler } from "@/lib/worker/registry";
import type { JobContext, JobResult } from "@/lib/worker/types";
import { withTenant } from "@/lib/db";
import { postPayment } from "@/lib/ledger/posting";
import { generateInvoices } from "@/lib/billing/invoicing";
import { applyPaymentToAccount } from "@/lib/billing/allocation";
import { paymentClearsSuspension } from "@/lib/subscriptions/lifecycle";
import {
  airtelProvider,
  tenantProviderFields,
} from "@/lib/payments/providers";
import { emitEventInTx } from "@/lib/webhooks";
import { expireDueNonRenewingSubscriptions, renewDueSubscriptions } from "@/lib/billing/renewal";
import { expireTrials } from "@/lib/billing/trial-expiry";
import {
  projectPlanToAttributes,
  radiusGroupFor,
  type RadiusVendor,
} from "@/lib/radius/provisioner";
import { RouterOsClient, type RouterOsReply } from "@/lib/network/routeros";
import { verifyResponseAuthenticator } from "@/lib/network/radius-client";
import { nasTargetsFrom, type NasTarget } from "@/lib/network/nas";
import { stkPush, type DarajaCredentials } from "@/lib/payments/daraja";
import { readCredential } from "@/lib/credentials";
import {
  suspendSubscriptionInRadius,
  syncSubscriptionToRadius,
} from "@/lib/radius/sync";
import { appUrlFor } from "@/lib/app-url";
import { hotspotAccessPeriod } from "@/lib/hotspot/validity";

// ---------------------------------------------------------------------------
// Payload helpers
// ---------------------------------------------------------------------------

function requireString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Job payload is missing "${name}"`);
  }
  return value.trim();
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

/** Read a string out of a JSON metadata column. */
function metadataString(metadata: unknown, name: string): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return null;
  }
  const value = (metadata as Record<string, unknown>)[name];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** The plan's RADIUS vendor, normalised to the projection's vocabulary. */
function planVendor(value: string | null | undefined): RadiusVendor {
  const vendor = (value ?? "").trim().toLowerCase();
  if (vendor === "wispr") return "wISPr";
  if (vendor === "cisco") return "cisco";
  return "mikrotik";
}

// ---------------------------------------------------------------------------
// RADIUS CoA / Packet of Disconnect
// ---------------------------------------------------------------------------

const COA_REQUEST = 11;
const COA_ACK = 12;
const COA_NAK = 13;

const ATTR_USER_NAME = 1;
const ATTR_NAS_IP_ADDRESS = 4;
const ATTR_ACCT_TERMINATE_CAUSE = 28;
const ATTR_ACCT_SESSION_ID = 32;

/** Acct-Terminate-Cause 1 = User Request. This is what makes it a
 *  Disconnect-Request rather than a plain CoA. */
const ACCT_TERMINATE_USER_REQUEST = 1;

function radiusAttribute(type: number, value: Buffer): Buffer {
  return Buffer.concat([Buffer.from([type, value.length + 2]), value]);
}

function radiusString(type: number, value: string): Buffer {
  return radiusAttribute(type, Buffer.from(value, "utf8"));
}

function radiusIp(type: number, value: string): Buffer {
  return radiusAttribute(type, Buffer.from(value.split(".").map(Number)));
}

/**
 * Build a Packet of Disconnect (RFC 5176).
 *
 * A CoA-Request that carries Acct-Terminate-Cause = User Request. The NAS
 * answers with a CoA-ACK when it has dropped the session and a CoA-NAK when
 * it has not — the NAK is the difference between "the customer is off the
 * network" and "the customer is still on it", so it is never treated as
 * success.
 */
export function buildDisconnectRequest(params: {
  username: string;
  sessionId: string;
  nasIp: string;
  identifier?: number;
}): Buffer {
  const identifier = params.identifier ?? Math.floor(Math.random() * 256);
  const authenticator = randomBytes(16);

  const attributes = [
    radiusString(ATTR_USER_NAME, params.username),
  ];

  // The session id is what tells the NAS which session to drop. It is
  // omitted when it is not known, because an empty id is worse than no id.
  if (params.sessionId) {
    attributes.push(radiusString(ATTR_ACCT_SESSION_ID, params.sessionId));
  }

  attributes.push(
    radiusIp(ATTR_NAS_IP_ADDRESS, params.nasIp),
    radiusAttribute(
      ATTR_ACCT_TERMINATE_CAUSE,
      Buffer.from([0, 0, 0, ACCT_TERMINATE_USER_REQUEST]),
    ),
  );

  const payload = Buffer.concat(attributes);

  const header = Buffer.alloc(4);
  header.writeUInt8(COA_REQUEST, 0);
  header.writeUInt8(identifier, 1);
  header.writeUInt16BE(20 + payload.length, 2);

  return Buffer.concat([header, authenticator, payload]);
}

/**
 * Send a CoA/PoD and wait for the NAS to answer.
 *
 * The response authenticator is checked, because a NAK from a NAS that does
 * not share the secret is not a real answer.
 */
export async function sendCoaRequest(params: {
  packet: Buffer;
  nasIp: string;
  port: number;
  secret: string;
  timeoutMs?: number;
}): Promise<{ ok: boolean; code: number | null; error?: string }> {
  const timeoutMs = params.timeoutMs ?? 5000;

  return new Promise((resolve) => {
    const socket = createSocket("udp4");
    let settled = false;

    const finish = (result: { ok: boolean; code: number | null; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // Already closed. Nothing to do.
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        code: null,
        error: `No CoA response from ${params.nasIp}:${params.port} within ${timeoutMs}ms`,
      });
    }, timeoutMs);

    socket.on("error", (err: Error) => {
      finish({
        ok: false,
        code: null,
        error: `Cannot send CoA to ${params.nasIp}:${params.port} — ${err.message}`,
      });
    });

    socket.on("message", (response: Buffer) => {
      if (response.length < 20) {
        finish({
          ok: false,
          code: null,
          error: "CoA response is shorter than the minimum packet length",
        });
        return;
      }

      const code = response[0]!;
      const length = response.readUInt16BE(2);
      const packet = response.subarray(0, length);

      const authenticatorValid = verifyResponseAuthenticator(
        packet,
        params.packet.subarray(4, 20),
        params.secret,
      );

      if (code === COA_ACK) {
        finish({
          ok: true,
          code,
          error: authenticatorValid
            ? undefined
            : "WARNING: the CoA response authenticator did not validate. The shared secret differs between the RADIUS server and the NAS.",
        });
        return;
      }

      if (code === COA_NAK) {
        finish({
          ok: false,
          code,
          error: `The NAS refused the disconnect request (CoA-NAK) for ${params.nasIp}. The session is probably still up.`,
        });
        return;
      }

      finish({
        ok: false,
        code,
        error: `Unexpected CoA response code ${code} from ${params.nasIp}`,
      });
    });

    socket.send(params.packet, params.port, params.nasIp, (err) => {
      if (err) {
        finish({
          ok: false,
          code: null,
          error: `Cannot send CoA to ${params.nasIp}:${params.port} — ${err.message}`,
        });
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Finding the live session
// ---------------------------------------------------------------------------

export interface RouterOsCredentials {
  username: string;
  password: string;
}

/**
 * The RouterOS sessions that belong to one RADIUS username.
 *
 * PPPoE and hotspot sessions are listed separately by RouterOS, and the
 * username is the field they share.
 */
export function findSessionsForUser(
  sessions: RouterOsReply[],
  username: string,
): RouterOsReply[] {
  const wanted = username.trim().toLowerCase();
  if (!wanted) return [];

  return sessions.filter((session) => {
    const name = session["name"] ?? session["user"] ?? session["username"];
    return (
      typeof name === "string" && name.trim().toLowerCase() === wanted
    );
  });
}

export type { NasTarget } from "@/lib/network/nas";

export interface WithdrawAccessResult {
  /** Live sessions that were found for the subscriber. */
  sessionsFound: number;
  /** Live sessions that were actually dropped. */
  disconnected: number;
  sessions: string[];
  failures: string[];
  attempts: string[];
}

/**
 * Take a subscriber off the network.
 *
 * Two mechanisms, in order:
 *
 *   1. The router itself. A live PPPoE or hotspot session is removed from
 *      the router, which closes the connection immediately. This is the
 *      mechanism that actually stops the traffic.
 *   2. A Packet of Disconnect to the NAS, used when the router would not
 *      remove the session. A NAK is a failure, not a success.
 *
 * When neither mechanism can be used the result says so. A subscriber that
 * is still connected after a suspension has to be visible to the operator,
 * because that is a customer who is still being served.
 */
export async function withdrawAccess(params: {
  nasDevices: NasTarget[];
  radiusUsername: string;
  routerOs?: RouterOsCredentials | null;
  timeoutMs?: number;
}): Promise<WithdrawAccessResult> {
  const result: WithdrawAccessResult = {
    sessionsFound: 0,
    disconnected: 0,
    sessions: [],
    failures: [],
    attempts: [],
  };

  const username = params.radiusUsername.trim();
  if (!username) {
    result.failures.push(
      "the subscription has no RADIUS username, so the live session cannot be identified",
    );
    return result;
  }

  if (params.nasDevices.length === 0) {
    result.failures.push(
      "no active NAS device is registered for this tenant, so the live session could not be identified or disconnected",
    );
    return result;
  }

  const routerOs = params.routerOs ?? null;

  for (const device of params.nasDevices) {
    const pending: Array<{ sessionId: string; label: string }> = [];
    let routerReachable = false;

    // A router registered with its own credentials uses those. The
    // environment is the fallback for the routers that were configured
    // before the platform stored per-device credentials.
    const routerUsername = device.routerUsername ?? routerOs?.username ?? null;
    const routerPassword = device.routerPassword ?? routerOs?.password ?? null;

    if (routerUsername && routerPassword) {
      const client = new RouterOsClient({
        host: device.nasName,
        username: routerUsername,
        password: routerPassword,
        timeoutMs: params.timeoutMs ?? 8000,
      });

      try {
        await client.login();
        routerReachable = true;
        result.attempts.push(`RouterOS ${device.nasName} reachable`);

        const ppp = await client.activePppSessions();
        const hotspot = await client.activeHotspotUsers();

        const matches = [
          ...findSessionsForUser(ppp, username).map((row) => ({
            row,
            kind: "ppp" as const,
          })),
          ...findSessionsForUser(hotspot, username).map((row) => ({
            row,
            kind: "hotspot" as const,
          })),
        ];

        result.sessionsFound += matches.length;

        for (const match of matches) {
          const id = match.row[".id"] ?? "";
          const label = `${match.kind === "ppp" ? "ppp" : "hotspot"} session ${id || "(no id)"} on ${device.nasName}`;
          try {
            await client.command([
              match.kind === "ppp"
                ? "/ppp/active/remove"
                : "/ip/hotspot/user/active/remove",
              `=.id=${id}`,
            ]);
            result.disconnected += 1;
            result.sessions.push(label);
            result.attempts.push(`removed ${label}`);
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            result.failures.push(`could not remove ${label}: ${message}`);
            pending.push({ sessionId: id, label });
          }
        }

        if (matches.length === 0) {
          result.attempts.push(
            `no live session for ${username} on ${device.nasName}`,
          );
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        result.failures.push(
          `RouterOS on ${device.nasName} is not reachable, so the live session could not be verified or removed: ${message}`,
        );
      } finally {
        client.close();
      }
    } else {
      result.failures.push(
        `no RouterOS credentials are configured for ${device.nasName}, so the live session could not be removed directly`,
      );
    }

    // When the router could not be reached there is no session id to send,
    // but a Disconnect-Request that names the subscriber is still worth
    // trying: some NASes will drop every session of that user.
    //
    // A CoA packet is authenticated with the shared secret, so without one
    // there is nothing to send. Saying so is better than sending a packet
    // the router will reject and reporting that as a refusal.
    if (!routerReachable) {
      if (!device.secret) {
        result.failures.push(
          device.secretError
            ? `the shared secret for ${device.nasName} could not be read, so the live session could not be disconnected: ${device.secretError}`
            : `no shared secret is configured for ${device.nasName}, so the live session could not be disconnected`,
        );
        continue;
      }

      const blind = buildDisconnectRequest({
        username,
        sessionId: "",
        nasIp: device.nasName,
      });

      const response = await sendCoaRequest({
        packet: blind,
        nasIp: device.nasName,
        port: device.coaPort,
        secret: device.secret,
        timeoutMs: params.timeoutMs ?? 5000,
      });

      if (response.ok) {
        result.disconnected += 1;
        result.sessions.push(`${username} on ${device.nasName}`);
        result.attempts.push(
          `disconnected ${username} on ${device.nasName} with a CoA`,
        );
      } else {
        result.failures.push(
          `could not disconnect ${username} on ${device.nasName}: ${response.error ?? "the NAS did not answer"}`,
        );
      }
    }

    // Fall back to a Packet of Disconnect for anything the router would not
    // remove, and for sessions the router API could not report.
    for (const session of pending) {
      if (!device.secret) {
        result.failures.push(
          device.secretError
            ? `the shared secret for ${device.nasName} could not be read, so ${session.label} could not be disconnected: ${device.secretError}`
            : `no shared secret is configured for ${device.nasName}, so ${session.label} could not be disconnected`,
        );
        continue;
      }

      const packet = buildDisconnectRequest({
        username,
        sessionId: session.sessionId,
        nasIp: device.nasName,
      });

      const response = await sendCoaRequest({
        packet,
        nasIp: device.nasName,
        port: device.coaPort,
        secret: device.secret,
        timeoutMs: params.timeoutMs ?? 5000,
      });

      if (response.ok) {
        result.disconnected += 1;
        result.sessions.push(session.label);
        result.attempts.push(`disconnected ${session.label} with a CoA`);
      } else {
        result.failures.push(
          `could not disconnect ${session.label}: ${response.error ?? "the NAS did not answer"}`,
        );
      }
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

/**
 * Apply a settled payment to the customer's account.
 *
 * This is the step that turns "a payment arrived" into "these bills are
 * settled and this much is left on the account as credit".
 *
 * It runs after `post_ledger_entry`, because the money has to be in the
 * books before the documents move. It is a separate job rather than part
 * of the ledger posting for exactly that reason: the two have different
 * failure modes. If the ledger posting fails the money is not recorded and
 * the payment is still unapplied; if this fails the money IS recorded and
 * the bills are still open. Retrying the second is harmless.
 *
 * IDEMPOTENCY
 * -----------
 * The worker delivers at-least-once, so this handler can run twice for the
 * same payment. An allocation row for that payment is the marker: if one
 * exists, the payment has already been applied and this is a no-op. That
 * check happens inside the tenant transaction, so two concurrent runs
 * cannot both get past it.
 */
export async function handleApplyPayment(
  ctx: JobContext,
): Promise<JobResult> {
  const intentId = requireString(ctx.payload.intentId, "intentId");

  const outcome = await withTenant(ctx.tenantId, async (tx) => {
    const intent = await tx.paymentIntent.findFirst({
      where: { id: intentId, tenantId: ctx.tenantId },
    });

    if (!intent) {
      throw new Error(
        `Payment intent ${intentId} was not found for tenant ${ctx.tenantId}`,
      );
    }

    if (intent.status !== "success") {
      throw new Error(
        `Payment intent ${intentId} is "${intent.status}"; only a settled payment may be applied to an account`,
      );
    }

    // Already applied. The worker is at-least-once and this is not a
    // repeat of the money — it is a repeat of the work.
    const existing = await tx.paymentAllocation.findFirst({
      where: { paymentIntentId: intent.id },
      select: { id: true },
    });
    if (existing) {
      return {
        applied: false,
        detail: `Payment ${intentId} was already applied to the account`,
      };
    }

    const result = await applyPaymentToAccount(tx, {
      tenantId: ctx.tenantId,
      customerId: intent.customerId,
      paymentIntentId: intent.id,
      amountMinor: intent.amountMinor,
      settledAt: intent.settledAt ?? new Date(),
    });

    return {
      applied: true,
      detail:
        `Applied KES ${Number(result.appliedMinor / 100n).toLocaleString("en-KE")} ` +
        `to ${result.slices.filter((s) => s.kind === "invoice").length} invoice(s)` +
        (result.creditMinor > 0n
          ? `; KES ${Number(result.creditMinor / 100n).toLocaleString("en-KE")} held as credit`
          : ""),
    };
  });

  return { ok: true, detail: outcome.detail };
}

/**
 * Confirm an Airtel Money payment, and settle it if it really happened.
 *
 * WHY THIS IS A SEPARATE JOB
 * --------------------------
 * Airtel's callback is a notification, not a verdict: its status code
 * comes from a narrow vocabulary, and a "failed" callback is not proof that
 * a payment failed for good. So the callback only records what Airtel said
 * and queues this job, and THIS job asks Airtel what actually happened.
 *
 * The enquiry is the only thing that credits an Airtel payment. It runs
 * through the queue so a slow or unreachable Airtel is retried rather than
 * lost, and it is idempotent: the payment's status transition is
 * conditional, so two runs cannot both win.
 *
 * THE THREE OUTCOMES
 * ------------------
 *   success — the money moved. It is settled like any other payment:
 *            posted to the ledger, applied to the bills, and the service
 *            released.
 *   failed  — Airtel says the payment did not happen. The service is NOT
 *            released; a subscription that was suspended for non-payment
 *            stays suspended.
 *   pending — the customer has not answered yet. Nothing is credited and
 *            the job asks again later.
 */
export async function handleVerifyAirtelPayment(
  ctx: JobContext,
): Promise<JobResult> {
  const intentId = requireString(ctx.payload.intentId, "intentId");
  const transactionId = requireString(ctx.payload.transactionId, "transactionId");

  const outcome = await withTenant(ctx.tenantId, async (tx) => {
    const intent = await tx.paymentIntent.findFirst({
      where: { id: intentId, tenantId: ctx.tenantId },
      select: {
        id: true,
        status: true,
        customerId: true,
        subscriptionId: true,
        amountMinor: true,
        settledAt: true,
        tenant: {
          select: {
            mpesaEnvironment: true,
            mpesaShortCode: true,
            mpesaConsumerKey: true,
            mpesaConsumerSecret: true,
            mpesaPasskey: true,
            airtelEnvironment: true,
            airtelClientId: true,
            airtelClientSecret: true,
            airtelCallbackSecret: true,
          },
        },
      },
    });

    if (!intent) {
      throw new Error(
        `Payment intent ${intentId} was not found for tenant ${ctx.tenantId}`,
      );
    }

    // Already settled. The worker is at-least-once.
    if (intent.status === "success") {
      return {
        status: "already" as const,
        detail: `Payment ${intentId} was already settled`,
      };
    }

    const provider = tenantProviderFields(ctx.tenantId, intent.tenant);
    if (!airtelProvider.isConfigured(provider)) {
      throw new Error(
        "This operator has no Airtel Money credentials, so the payment cannot be confirmed.",
      );
    }

    const confirmed = await airtelProvider.confirmTransaction(
      provider,
      transactionId,
    );

    if (confirmed.status === "pending" || confirmed.status === "unknown") {
      // Ask again. The job's own retry does it, and the queue's backoff
      // gives the customer time to answer the prompt.
      return {
        status: "pending" as const,
        detail: `Airtel says the payment is ${confirmed.status}: ${confirmed.message}`,
      };
    }

    if (confirmed.status === "failed") {
      // Airtel says the money did not move. The payment is recorded as
      // failed and the service is NOT released — a customer who owes money
      // stays off the network.
      const moved = await tx.paymentIntent.updateMany({
        where: { id: intent.id, status: { in: ["initiated", "pending"] } },
        data: {
          status: "failed",
          failureReason: confirmed.message || "Airtel Money reported a failure",
          failedAt: new Date(),
        },
      });

      if (moved.count === 1) {
        if (intent.subscriptionId) {
          await tx.jobQueue.create({
            data: {
              id: crypto.randomUUID(),
              tenantId: ctx.tenantId,
              kind: "suspend_subscription",
              payload: {
                subscriptionId: intent.subscriptionId,
                reason: "payment failed",
              },
              idempotencyKey: `suspend:${intent.id}`,
            },
          });
        }
        await emitEventInTx(tx, ctx.tenantId, "payment.failed", {
          paymentIntentId: intent.id,
          customerId: intent.customerId,
          provider: "airtel",
          reason: confirmed.message,
        });
      }

      return {
        status: "failed" as const,
        detail: `Airtel Money confirmed the payment did not happen: ${confirmed.message}`,
      };
    }

    // Success, confirmed by Airtel.
    //
    // The transition is conditional, so two concurrent runs cannot both
    // win, and everything after it happens through the queue so a failure
    // is retried rather than silently dropping the money.
    const moved = await tx.paymentIntent.updateMany({
      where: { id: intent.id, status: { in: ["initiated", "pending"] } },
      data: {
        status: "success",
        settledAt: intent.settledAt ?? new Date(),
        ...(confirmed.receipt
          ? { mpesaReceiptNumber: confirmed.receipt }
          : {}),
      },
    });

    if (moved.count !== 1) {
      return {
        status: "already" as const,
        detail: `Payment ${intentId} was already settled by another run`,
      };
    }

    await tx.jobQueue.create({
      data: {
        id: crypto.randomUUID(),
        tenantId: ctx.tenantId,
        kind: "post_ledger_entry",
        payload: {
          intentId: intent.id,
          amountMinor: intent.amountMinor.toString(),
          customerId: intent.customerId,
        },
        idempotencyKey: `ledger:${intent.id}`,
      },
    });

    await tx.jobQueue.create({
      data: {
        id: crypto.randomUUID(),
        tenantId: ctx.tenantId,
        kind: "apply_payment",
        payload: { intentId: intent.id },
        idempotencyKey: `apply:${intent.id}`,
      },
    });

    if (intent.subscriptionId) {
      await tx.jobQueue.create({
        data: {
          id: crypto.randomUUID(),
          tenantId: ctx.tenantId,
          kind: "release_service",
          payload: { intentId: intent.id },
          idempotencyKey: `release:${intent.id}`,
        },
      });
    }

    await emitEventInTx(tx, ctx.tenantId, "payment.settled", {
      paymentIntentId: intent.id,
      customerId: intent.customerId,
      provider: "airtel",
      amountMinor: intent.amountMinor.toString(),
      receipt: confirmed.receipt,
    });

    return {
      status: "settled" as const,
      detail: `Airtel Money confirmed KES ${Number(
        intent.amountMinor / 100n,
      ).toLocaleString("en-KE")} for customer ${intent.customerId}`,
    };
  });

  if (outcome.status === "pending") {
    // The job is retried, and the retry is what asks again.
    return { ok: true, detail: outcome.detail };
  }

  return { ok: true, detail: outcome.detail };
}

/**
 * Post a settled payment to the ledger.
 *
 * Cash up, receivables down. The payment was already settled by the M-Pesa
 * callback; this job is the part of the pipeline that makes the money
 * visible in the books.
 */
export async function handlePostLedgerEntry(
  ctx: JobContext,
): Promise<JobResult> {
  const intentId = requireString(ctx.payload.intentId, "intentId");

  const posted = await withTenant(ctx.tenantId, async (tx) => {
    const intent = await tx.paymentIntent.findFirst({
      where: { id: intentId, tenantId: ctx.tenantId },
    });

    if (!intent) {
      throw new Error(
        `Payment intent ${intentId} was not found for tenant ${ctx.tenantId}`,
      );
    }

    if (intent.status !== "success") {
      throw new Error(
        `Payment intent ${intentId} is "${intent.status}"; only a settled payment may be posted to the ledger`,
      );
    }

    return postPayment(tx, {
      id: intent.id,
      tenantId: intent.tenantId,
      customerId: intent.customerId,
      amountMinor: intent.amountMinor,
      settledAt: intent.settledAt,
    });
  });

  return {
    ok: true,
    detail: posted.created
      ? `Posted payment ${intentId} to the ledger as entry ${posted.entryId}`
      : `Payment ${intentId} was already posted as entry ${posted.entryId}`,
  };
}

/**
 * Release the service after a payment.
 *
 * The subscription goes back to active, the trial flags are cleared when the
 * payment was the trial conversion, and the plan attributes are projected
 * again so the subscriber can actually connect.
 */
export async function handleReleaseService(ctx: JobContext): Promise<JobResult> {
  const intentId = requireString(ctx.payload.intentId, "intentId");

  const outcome = await withTenant(ctx.tenantId, async (tx) => {
    const intent = await tx.paymentIntent.findFirst({
      where: { id: intentId, tenantId: ctx.tenantId },
    });

    if (!intent) {
      throw new Error(
        `Payment intent ${intentId} was not found for tenant ${ctx.tenantId}`,
      );
    }

    const subscriptionId =
      intent.subscriptionId ?? metadataString(intent.metadata, "subscriptionId");
    const metadataRouterId = metadataString(intent.metadata, "routerId");

    if (!subscriptionId) {
      return {
        released: false,
        subscriptionId: null,
        attributes: 0,
        detail: `Payment ${intentId} is not attached to a subscription, so there is no service to release`,
      };
    }

    if (intent.status !== "success") {
      throw new Error(
        `Payment intent ${intentId} is "${intent.status}"; the service may only be released for a settled payment`,
      );
    }

    const subscription = await tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId: ctx.tenantId },
      include: { plan: true, radiusProvision: { select: { nasDeviceId: true } } },
    });

    if (!subscription) {
      throw new Error(
        `Subscription ${subscriptionId} was not found for tenant ${ctx.tenantId}`,
      );
    }

    /*
     * An operator's pause outranks the money.
     *
     * A customer who is paused for a holiday stays paused when they pay
     * their bill early. The pause is a decision somebody made by hand, and
     * a payment is not a decision — it is a fact about money. Only the
     * operator can undo an operator's pause.
     *
     * This check is HERE rather than in each caller because there are
     * three callers — the STK callback, the paybill confirmation and the
     * portal — and the one that forgot it would be the one that let a
     * paying customer's holiday end early.
     */
    if (!paymentClearsSuspension(subscription.suspendReason)) {
      return {
        released: false,
        subscriptionId: null,
        attributes: 0,
        detail: `Subscription ${subscription.id} is paused by the operator (${subscription.suspendReason ?? "paused"}); a payment does not release it`,
      };
    }

    const data: Prisma.SubscriptionUpdateManyMutationInput = { status: "active" };
    if (subscription.endedAt) data.endedAt = null;

    // A prepaid hotspot window begins when payment settles, not when the
    // customer first requested the M-Pesa prompt. The inline portal status
    // route uses the same pending-only transition, so the two paths race
    // safely and cannot extend the packet on repeated polls.
    if (subscription.accessType === "hotspot" && subscription.status === "pending") {
      const period = hotspotAccessPeriod(
        new Date(),
        subscription.plan.validityDays,
      );
      data.currentPeriodStart = period.start;
      data.currentPeriodEnd = period.end;
    }

    const reason = metadataString(intent.metadata, "reason");
    if (subscription.isTrial && reason === "trial_conversion") {
      data.isTrial = false;
      data.trialConvertedAt = new Date();
    }

    const transitioned = await tx.subscription.updateMany({
      where: {
        id: subscription.id,
        tenantId: ctx.tenantId,
        status: subscription.status,
        suspendReason: subscription.suspendReason,
      },
      data,
    });

    if (transitioned.count === 0) {
      // The portal poll may have activated a pending hotspot packet while
      // this worker was processing the same payment. Continue only when the
      // resulting state is already active and not operator-paused.
      const current = await tx.subscription.findFirst({
        where: { id: subscription.id, tenantId: ctx.tenantId },
        select: { status: true, suspendReason: true },
      });
      if (!current || current.status !== "active" || current.suspendReason) {
        return {
          released: false,
          subscriptionId: null,
          attributes: 0,
          detail: `Subscription ${subscription.id} changed while payment release was being applied; the operator's state was preserved`,
        };
      }
    }

    // Project the plan again, so the subscriber can log back in.
    const attributes = projectPlanToAttributes(
      {
        downloadKbps: subscription.plan.downloadKbps,
        uploadKbps: subscription.plan.uploadKbps,
        dataCapBytes: subscription.plan.dataCapBytes,
      },
      planVendor(subscription.plan.radiusVendor),
    );

    await tx.radiusProvision.upsert({
      where: { subscriptionId: subscription.id },
      create: {
        tenantId: ctx.tenantId,
        subscriptionId: subscription.id,
        attributes: attributes as unknown as Prisma.InputJsonValue,
        state: "pending",
      },
      update: {
        attributes: attributes as unknown as Prisma.InputJsonValue,
        state: "pending",
        appliedAt: null,
        lastError: null,
      },
    });

    return {
      released: true,
      subscriptionId: subscription.id,
      attributes: attributes.length,
      routerId: metadataRouterId ?? subscription.radiusProvision?.nasDeviceId ?? null,
      detail: "",
    };
  });

  if (!outcome.released || !outcome.subscriptionId) {
    return { ok: true, detail: outcome.detail };
  }

  const synced = await syncSubscriptionToRadius(
    ctx.tenantId,
    outcome.subscriptionId,
    outcome.routerId,
  );

  await withTenant(ctx.tenantId, (tx) =>
    tx.radiusProvision.updateMany({
      where: { tenantId: ctx.tenantId, subscriptionId: outcome.subscriptionId! },
      data: {
        state: synced.ok ? "applied" : "failed",
        appliedAt: synced.ok ? new Date() : null,
        lastError: synced.ok ? null : synced.reason,
        attempts: { increment: 1 },
      },
    }),
  );

  if (!synced.ok) {
    return {
      ok: false,
      detail: "Subscription " + outcome.subscriptionId + " was paid and activated, but access could not be provisioned: " + synced.reason,
    };
  }

  return {
    ok: true,
    detail: "Subscription " + outcome.subscriptionId + " is active; " + outcome.attributes + " RADIUS attribute(s) projected and login " + synced.username + " provisioned",
  };
}

/**
 * Withdraw the service.
 *
 * The subscription stops being usable, and the live session is disconnected.
 * The status change alone is not enough: removing the reply attributes only
 * stops the NEXT login, and a customer who never reconnects is still being
 * served for free.
 *
 * When the disconnect genuinely cannot be done, that is recorded — in the job
 * queue's error and in the tenant's notification log — and the handler
 * reports a failure so the job is retried. It never reports a success it did
 * not achieve.
 */
export async function handleSuspendSubscription(
  ctx: JobContext,
): Promise<JobResult> {
  const subscriptionId = requireString(ctx.payload.subscriptionId, "subscriptionId");
  const reason = optionalString(ctx.payload.reason) ?? "suspended";
  const expectedPeriodEnd = optionalString(ctx.payload.expectedPeriodEnd);

  const subject = await withTenant(ctx.tenantId, async (tx) => {
    const subscription = await tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId: ctx.tenantId },
      include: {
        customer: true,
        radiusProvision: { select: { nasDeviceId: true } },
      },
    });

    if (!subscription) {
      throw new Error(
        `Subscription ${subscriptionId} was not found for tenant ${ctx.tenantId}`,
      );
    }

    // Expiry jobs carry the exact period end they observed. A renewal that
    // advanced the subscription before this job ran makes the old disconnect
    // stale; never let an old expiry job undo that renewal.
    if (expectedPeriodEnd) {
      const expected = new Date(expectedPeriodEnd);
      if (
        !Number.isFinite(expected.getTime()) ||
        subscription.status !== "expired" ||
        subscription.currentPeriodEnd.getTime() !== expected.getTime()
      ) {
        return { stale: true, id: subscription.id };
      }
    }

    // Withdraw the entitlement first. Even if the disconnect fails, the
    // subscription must not be usable from now on.
    const ended = ["expired", "cancelled", "terminated"];
    if (!ended.includes(subscription.status)) {
      await tx.subscription.update({
        where: { id: subscription.id },
        data: { status: "suspended" },
      });

      // The subscriber has lost service. That is the single most useful thing
      // an operator's own tooling can be told about, and it is written in the
      // same transaction as the status change so the two cannot disagree.
      await emitEventInTx(tx, ctx.tenantId, "subscriber.suspended", {
        subscriptionId: subscription.id,
        customerId: subscription.customerId,
        status: "suspended",
        reason,
      });
    }

    // Clear the projection, so the platform's own record of what this
    // subscriber is entitled to is empty.
    //
    // This is NOT what stops them logging in. What stops them logging in is
    // the removal of their row from FreeRADIUS, below — the RADIUS server
    // answers from its own database, and the platform's projection is not
    // in that path. Clearing this is housekeeping; removing the radcheck
    // row is the control.
    await tx.radiusProvision.updateMany({
      where: { subscriptionId: subscription.id, tenantId: ctx.tenantId },
      data: { attributes: [] as unknown as Prisma.InputJsonValue, appliedAt: null },
    });

    const devices = await tx.nasDevice.findMany({
      where: { tenantId: ctx.tenantId, isActive: true },
      select: {
        id: true,
        name: true,
        nasName: true,
        radiusSecret: true,
        routerUsername: true,
        routerPassword: true,
        ipAddress: true,
        coaPort: true,
        vendor: true,
      },
    });

    return {
      stale: false,
      id: subscription.id,
      routerId: subscription.radiusProvision?.nasDeviceId ?? null,
      radiusUsername: subscription.radiusUsername,
      phone: subscription.customer.phone,
      devices: nasTargetsFrom(devices, ctx.tenantId),
    };
  });

  if (subject.stale) {
    return {
      ok: true,
      detail: `Skipped stale expiry job for subscription ${subject.id}; its period or status changed after the expiry was queued.`,
    };
  }

  // Remove the subscriber from the configured authentication target BEFORE anything else.
  //
  // The disconnect below kicks the live session. This removes the ability
  // to start a new one: the password row goes, so the RADIUS server has
  // nothing to check them against and rejects the request.
  //
  // The order is deliberate. Doing the disconnect first would leave a
  // window in which a suspended subscriber could still log in again.
  //
  // It has to happen here. The platform marking a subscription "suspended"
  // does not make FreeRADIUS refuse it — the RADIUS server answers from
  // its own database, and until the row is gone the old password still
  // works. A subscriber suspended for non-payment who can still dial in is
  // a subscriber who is still costing money.
  const radiusSuspend = await suspendSubscriptionInRadius(
    ctx.tenantId,
    subject.id,
    subject.routerId,
  );

  const outcome = await withdrawAccess({
    nasDevices: subject.devices,
    radiusUsername: subject.radiusUsername,
    routerOs: routerOsCredentials(),
  });

  // Renewal can commit while the router disconnect is in flight. Re-read
  // the entitlement after the network action; if a newer period won, apply
  // that current state again so this old expiry cannot leave it disabled.
  if (expectedPeriodEnd) {
    const current = await withTenant(ctx.tenantId, (tx) =>
      tx.subscription.findFirst({
        where: { id: subject.id, tenantId: ctx.tenantId },
        select: { status: true, currentPeriodEnd: true },
      }),
    );
    const expected = new Date(expectedPeriodEnd);
    if (
      current &&
      (current.status !== "expired" ||
        current.currentPeriodEnd.getTime() !== expected.getTime())
    ) {
      const reapplied = await syncSubscriptionToRadius(
        ctx.tenantId,
        subject.id,
        subject.routerId,
      );
      if (!reapplied.ok) {
        return {
          ok: false,
          detail:
            "The subscription changed during expiry, but its current access could not be re-applied: " +
            reapplied.reason,
        };
      }
      return {
        ok: true,
        detail:
          "The expiry job was superseded by a newer subscription state; access was re-applied for login " +
          reapplied.username,
      };
    }
  }

  if (outcome.failures.length > 0) {
    await recordDisconnectFailure({
      tenantId: ctx.tenantId,
      subscriptionId: subject.id,
      radiusUsername: subject.radiusUsername,
      phone: subject.phone,
      reason,
      failures: outcome.failures,
    });

    return {
      ok: false,
      detail:
        `Subscription ${subject.id} is no longer usable, but the live session for ` +
        `${subject.radiusUsername} could NOT be disconnected: ${outcome.failures.join("; ")}`,
    };
  }

  // If the subscriber could not be removed from FreeRADIUS, they can still
  // log in. The live session may have been disconnected, but the next
  // attempt would succeed. That is not a suspension, and saying so would be
  // a lie the operator acts on.
  if (!radiusSuspend.ok) {
    return {
      ok: false,
      detail:
        `Subscription ${subject.id} was marked suspended and ` +
        `${outcome.disconnected} live session(s) were disconnected, but the ` +
        `subscriber could NOT be removed from FreeRADIUS: ${radiusSuspend.reason}. ` +
        `They may still be able to log in.`,
    };
  }

  return {
    ok: true,
    detail:
      `Subscription ${subject.id} suspended; ${outcome.disconnected} live session(s) disconnected` +
      (outcome.attempts.length > 0 ? ` (${outcome.attempts.join("; ")})` : "") +
      "; the subscriber was removed from FreeRADIUS.",
  };
}

/**
 * Project the plan into the RADIUS attributes and record the projection.
 *
 * The record is what answers "what did we tell the router to do" when a
 * customer says their speed is wrong.
 */
export async function handleProvisionSubscription(
  ctx: JobContext,
): Promise<JobResult> {
  const subscriptionId = requireString(ctx.payload.subscriptionId, "subscriptionId");
  const routerId = optionalString(ctx.payload.routerId);

  const projection = await withTenant(ctx.tenantId, async (tx) => {
    const subscription = await tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId: ctx.tenantId },
      include: { plan: true, radiusProvision: { select: { nasDeviceId: true } } },
    });

    if (!subscription) {
      throw new Error(
        `Subscription ${subscriptionId} was not found for tenant ${ctx.tenantId}`,
      );
    }

    const attributes = projectPlanToAttributes(
      {
        downloadKbps: subscription.plan.downloadKbps,
        uploadKbps: subscription.plan.uploadKbps,
        dataCapBytes: subscription.plan.dataCapBytes,
      },
      planVendor(subscription.plan.radiusVendor),
    );

    const group = radiusGroupFor(
      subscription.plan.radiusGroup,
      subscription.isTrial,
    );

    await tx.radiusProvision.upsert({
      where: { subscriptionId: subscription.id },
      create: {
        tenantId: ctx.tenantId,
        subscriptionId: subscription.id,
        attributes: attributes as unknown as Prisma.InputJsonValue,
        state: "pending",
      },
      update: {
        attributes: attributes as unknown as Prisma.InputJsonValue,
        state: "pending",
        appliedAt: null,
        lastError: null,
      },
    });

    return {
      attributes,
      group,
      planName: subscription.plan.name,
    };
  });

  // The projection above is not itself provisioning. Write the subscriber
  // to the configured target: shared FreeRADIUS when available, otherwise
  // the selected RouterOS device (or the first reachable device).
  const sync = await syncSubscriptionToRadius(ctx.tenantId, subscriptionId, routerId);

  await withTenant(ctx.tenantId, (tx) =>
    tx.radiusProvision.updateMany({
      where: { tenantId: ctx.tenantId, subscriptionId },
      data: {
        state: sync.ok ? "applied" : "failed",
        appliedAt: sync.ok ? new Date() : null,
        lastError: sync.ok ? null : sync.reason,
        attempts: { increment: 1 },
      },
    }),
  );

  if (!sync.ok) {
    return {
      ok: false,
      detail:
        `Projected ${projection.attributes.length} RADIUS attribute(s) for ` +
        `${subscriptionId} (${projection.planName}, group ${projection.group}), ` +
        `but provisioning failed: ${sync.reason}`,
    };
  }

  return {
    ok: true,
    detail:
      `Projected ${projection.attributes.length} RADIUS attribute(s) for ` +
      `${subscriptionId} (${projection.planName}, group ${projection.group}) ` +
      `and provisioned login ${sync.username}.`,
  };
}

/**
 * Collect the first payment of a converted trial.
 *
 * The trial stays pending until the money arrives: an STK push that fails
 * does not grant free service. A conversion that cannot even be attempted —
 * the operator has no M-Pesa configuration — expires the trial instead of
 * leaving the customer on it indefinitely.
 */
export async function handleInitiateTrialConversion(
  ctx: JobContext,
): Promise<JobResult> {
  const subscriptionId = requireString(ctx.payload.subscriptionId, "subscriptionId");

  const context = await withTenant(ctx.tenantId, async (tx) => {
    const subscription = await tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId: ctx.tenantId },
      include: { customer: true, plan: true, tenant: true },
    });

    if (!subscription) {
      throw new Error(
        `Subscription ${subscriptionId} was not found for tenant ${ctx.tenantId}`,
      );
    }

    const intents = await tx.paymentIntent.findMany({
      where: {
        tenantId: ctx.tenantId,
        customerId: subscription.customerId,
        status: { in: ["initiated", "pending"] },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    const existing =
      intents.find(
        (intent) =>
          intent.subscriptionId === subscription.id ||
          metadataString(intent.metadata, "subscriptionId") === subscription.id,
      ) ?? null;

    return {
      subscription,
      intent: existing,
    };
  });

  const { subscription, intent } = context;
  const phone = subscription.customer.phone;

  if (!phone) {
    await expireTrial(ctx.tenantId, subscription.id, "the customer has no phone number on file");
    return {
      ok: false,
      detail:
        `Trial ${subscription.id} cannot be converted: the customer has no phone number on file`,
    };
  }

  const tenant = subscription.tenant;
  if (
    !tenant.mpesaConsumerKey ||
    !tenant.mpesaConsumerSecret ||
    !tenant.mpesaShortCode
  ) {
    await expireTrial(
      ctx.tenantId,
      subscription.id,
      "M-Pesa is not configured for this operator",
    );
    return {
      ok: false,
      detail:
        `Trial ${subscription.id} cannot be converted: M-Pesa is not configured for this operator`,
    };
  }

  if (intent?.checkoutRequestId) {
    return {
      ok: true,
      detail: `Trial ${subscription.id} was already converted: STK push ${intent.checkoutRequestId} is in flight`,
    };
  }

  const paymentIntent =
    intent ??
    (await withTenant(ctx.tenantId, (tx) =>
      tx.paymentIntent.create({
        data: {
          tenantId: ctx.tenantId,
          customerId: subscription.customerId,
          subscriptionId: subscription.id,
          amountMinor: subscription.plan.priceMinor,
          currency: "KES",
          phone,
          status: "initiated",
          metadata: {
            subscriptionId: subscription.id,
            reason: "trial_conversion",
          },
        },
      }),
    ));

  // The secret and the passkey are decrypted on the way out. They are
  // stored encrypted with APP_ENCRYPTION_KEY, bound to this tenant and
  // column, so a value copied into another operator's row cannot be read.
  const creds: DarajaCredentials = {
    consumerKey: tenant.mpesaConsumerKey,
    consumerSecret: readCredential(
      tenant.id,
      "mpesa_consumer_secret",
      tenant.mpesaConsumerSecret,
    )!,
    shortCode: tenant.mpesaShortCode,
    passkey:
      readCredential(tenant.id, "mpesa_passkey", tenant.mpesaPasskey) ??
      undefined,
    env:
      tenant.mpesaEnvironment === "production" ? "production" : "sandbox",
  };

  try {
    const push = await stkPush(creds, {
      phone,
      amountMinor: paymentIntent.amountMinor,
      accountReference: subscription.customer.accountNumber,
      transactionDesc: `${subscription.plan.name} — ${subscription.customer.accountNumber}`,
      callbackUrl: appUrlFor("/api/payments/stk/callback"),
    });

    await withTenant(ctx.tenantId, (tx) =>
      tx.paymentIntent.update({
        where: { id: paymentIntent.id },
        data: {
          checkoutRequestId: push.checkoutRequestId,
          merchantRequestId: push.merchantRequestId,
          status: "pending",
        },
      }),
    );

    return {
      ok: true,
      detail: `Trial ${subscription.id}: STK push ${push.checkoutRequestId} sent for intent ${paymentIntent.id}`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);

    await withTenant(ctx.tenantId, (tx) =>
      tx.paymentIntent.update({
        where: { id: paymentIntent.id },
        data: { status: "failed", failureReason: message },
      }),
    );

    throw new Error(`STK push for trial ${subscription.id} failed: ${message}`);
  }
}

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

/**
 * Record that a live session could not be disconnected.
 *
 * The operator has to be able to see it: a suspended customer who is still
 * connected is still being served, and the only way to chase that is to make
 * it visible. The job queue keeps the error too, but a job that is retried
 * until it gives up is not a record anybody reads.
 */
async function recordDisconnectFailure(params: {
  tenantId: string;
  subscriptionId: string;
  radiusUsername: string;
  phone: string | null;
  reason: string;
  failures: string[];
}): Promise<void> {
  const detail = params.failures.join("; ");

  await withTenant(params.tenantId, (tx) =>
    tx.notification.create({
      data: {
        tenantId: params.tenantId,
        kind: "suspension",
        channel: "sms",
        recipient: params.phone ?? "operator",
        body:
          `Subscription ${params.subscriptionId} was suspended (${params.reason}) but the ` +
          `live session for ${params.radiusUsername} could not be disconnected: ${detail}`,
        status: "failed",
        error: detail,
      },
    }),
  );
}

/**
 * End a trial that cannot be converted.
 *
 * A trial that cannot be charged must not become free service. The
 * subscription is expired and the live session is disconnected, the same way
 * a failed payment is handled.
 */
async function expireTrial(
  tenantId: string,
  subscriptionId: string,
  reason: string,
): Promise<void> {
  const subject = await withTenant(tenantId, async (tx) => {
    const subscription = await tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId },
      include: { customer: true },
    });

    if (!subscription) return null;

    await tx.subscription.update({
      where: { id: subscription.id },
      data: { status: "expired", endedAt: new Date(), isTrial: false },
    });

    await tx.radiusProvision.updateMany({
      where: { subscriptionId: subscription.id, tenantId },
      data: {
        attributes: [] as unknown as Prisma.InputJsonValue,
        appliedAt: null,
      },
    });

    const devices = await tx.nasDevice.findMany({
      where: { tenantId, isActive: true },
      select: {
        id: true,
        name: true,
        nasName: true,
        radiusSecret: true,
        routerUsername: true,
        routerPassword: true,
        ipAddress: true,
        coaPort: true,
        vendor: true,
      },
    });

    return {
      id: subscription.id,
      radiusUsername: subscription.radiusUsername,
      phone: subscription.customer.phone,
      devices: nasTargetsFrom(devices, tenantId),
    };
  });

  if (!subject) return;

  // The network work happens outside the transaction: a router that does not
  // answer must not hold a database transaction open.
  const outcome = await withdrawAccess({
    nasDevices: subject.devices,
    radiusUsername: subject.radiusUsername,
    routerOs: routerOsCredentials(),
  });

  if (outcome.failures.length > 0) {
    await recordDisconnectFailure({
      tenantId,
      subscriptionId: subject.id,
      radiusUsername: subject.radiusUsername,
      phone: subject.phone,
      reason,
      failures: outcome.failures,
    });
  }
}

/** RouterOS API credentials, from the environment. */
export function routerOsCredentials(): RouterOsCredentials | null {
  const username = process.env.ROUTEROS_USER;
  const password = process.env.ROUTEROS_PASSWORD;
  if (!username || !password) return null;
  return { username, password };
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

/**
 * Issue the invoices for a period.
 *
 * The recurring run. It takes the window to bill from the payload, or bills
 * the calendar month that is running when nothing is given.
 */
export async function handleGenerateInvoices(ctx: JobContext): Promise<JobResult> {
  const requested = optionalString(ctx.payload.periodStart);
  const periodStart = requested ? new Date(requested) : startOfCurrentMonth();

  if (Number.isNaN(periodStart.getTime())) {
    throw new Error(`Job payload has an invalid periodStart: ${requested}`);
  }

  const result = await generateInvoices(ctx.tenantId, periodStart);

  const total = result.invoices.reduce(
    (sum, invoice) => sum + invoice.totalMinor,
    0n,
  );

  return {
    ok: true,
    detail:
      `Invoiced ${result.invoices.length} subscription(s) for the period starting ` +
      `${result.periodStart.toISOString().slice(0, 10)}; ` +
      `${result.invoices.map((i) => i.number).join(", ") || "no invoices"}; ` +
      `total ${total} minor units`,
  };
}

/** Midnight UTC on the first day of the current month. */
function startOfCurrentMonth(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * Renew the subscriptions whose period has ended.
 *
 * The automatic run. It is the thing that makes the platform bill
 * without anybody pressing a button, and it is the thing that has to be
 * safe to run twice — because it will be, whenever the worker is
 * restarted mid-run or two workers start at once.
 *
 * It is safe because a renewal refuses a subscription whose period has
 * not ended, so the second run finds nothing left to do.
 */
async function handleRenewSubscriptions(ctx: JobContext): Promise<JobResult> {
  const limit = optionalNumber(ctx.payload.limit) ?? 500;
  const budget = optionalNumber(ctx.payload.budgetMinor);

  const result = await renewDueSubscriptions(ctx.tenantId, {
    reason: "automatic",
    limit,
    ...(budget !== undefined ? { budgetMinor: BigInt(Math.round(budget)) } : {}),
  });

  // A run where some renewals failed is a run worth retrying, but only
  // for the failures. The job is reported as not-ok so the worker's
  // backoff applies, and the detail names how many failed so the
  // operator can see whether it is one bad subscription or a systemic
  // problem.
  return {
    ok: result.failed === 0,
    detail:
      `Renewed ${result.renewed} subscription(s); ` +
      `skipped ${result.skipped}; failed ${result.failed}; ` +
      `total ${result.totalMinor} minor units`,
  };
}

/**
 * End the trials that have run out.
 *
 * The recurring run. Without it a trial that nobody converts stays live
 * until a human notices, which for an ISP that gives free service for a
 * fortnight is a leak, not a feature.
 */
async function handleCheckTrialExpiry(ctx: JobContext): Promise<JobResult> {
  const result = await expireTrials(ctx.tenantId, new Date());

  return {
    ok: true,
    detail:
      `Checked the trials: ${result.converted.length} converted, ` +
      `${result.suspended.length} suspended, ${result.skipped} still running`,
  };
}

/**
 * Read a number out of a job payload.
 *
 * The payload is JSON that came from a cron definition or an API call,
 * so the value might be a number, or a string that holds a number, or
 * missing entirely. All three are handled, because a job that throws on
 * a malformed payload is a job that never runs.
 */
function optionalNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

registerJobHandler("post_ledger_entry", handlePostLedgerEntry);
registerJobHandler("apply_payment", handleApplyPayment);
registerJobHandler("verify_airtel_payment", handleVerifyAirtelPayment);
registerJobHandler("release_service", handleReleaseService);
registerJobHandler("suspend_subscription", handleSuspendSubscription);
registerJobHandler("expire_nonrenewing_access", handleExpireNonRenewingSubscriptions);
registerJobHandler("provision_subscription", handleProvisionSubscription);
registerJobHandler("initiate_trial_conversion", handleInitiateTrialConversion);
registerJobHandler("generate_invoices", handleGenerateInvoices);
/**
 * Expire prepaid hotspot packets whose purchased access window has ended.
 * The renewal worker deliberately does not renew these subscriptions.
 */
export async function handleExpireNonRenewingSubscriptions(
  ctx: JobContext,
): Promise<JobResult> {
  const result = await expireDueNonRenewingSubscriptions(ctx.tenantId);
  return {
    ok: true,
    detail: `Scanned ${result.scanned} ended prepaid subscription(s); ${result.expired} entitlement(s) expired and queued for disconnect`,
  };
}

registerJobHandler("renew_subscriptions", handleRenewSubscriptions);
registerJobHandler("check_trial_expiry", handleCheckTrialExpiry);
