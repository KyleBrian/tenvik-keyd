/**
 * The integration hub: API keys and webhook endpoints, in one reading.
 *
 * WHY THE TWO LIVES HERE
 *
 * They are the two halves of the same thing. A key is how something calls
 * IN, and an endpoint is how the platform calls OUT. An operator wiring up
 * an integration has both in front of them at the same time — the key in
 * their integration's configuration and the URL in their own server — and
 * the question "is it working" is answered by the delivery history of the
 * endpoint and the last-use stamp of the key.
 *
 * WHY A KEY IS NEVER SHOWN AGAIN
 *
 * The database holds a SHA-256 of the token and the eight-character
 * prefix. The token itself exists in a readable form for exactly one
 * moment: the response that creates it. So this module never selects the
 * hash, and the console never shows the token. A key that is lost is a key
 * that is replaced, and the endpoint says so.
 *
 * WHY THE SECRET IS REDUCED TO A BOOLEAN
 *
 * The endpoint's signing secret is encrypted for storage because an HMAC
 * needs the secret itself — a hash cannot stand in for it. It is still
 * never shown again, so this module reduces the column to "is there a
 * recoverable secret" inside the function. The encrypted value does not
 * leave it, so it cannot reach the page through a spread, a serialised
 * prop, a debug dump, or a future edit to the table.
 */

import { withTenant } from "./db";
import type { StaffSession } from "./auth";

export interface HubApiKey {
  id: string;
  name: string;
  /** The visible prefix. Eight characters, and not a secret. */
  prefix: string;
  scopes: string[];
  isActive: boolean;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
}

export interface HubEndpoint {
  id: string;
  url: string;
  events: string[];
  isActive: boolean;
  createdAt: Date;
  /** Whether the endpoint can be signed for. */
  signed: boolean;
  deliveries: number;
  failedDeliveries: number;
}

export interface HubDelivery {
  id: string;
  endpointId: string;
  endpointUrl: string;
  event: string;
  status: string;
  attempts: number;
  responseCode: number | null;
  error: string | null;
  createdAt: Date;
}

/**
 * The operator's API keys.
 *
 * The tenant predicate is not redundant: `api_keys` is deliberately not
 * RLS-forced, because a key is looked up by its hash before the tenant is
 * known. The trade is that every query against it has to say whose rows it
 * wants, or it would list every operator's keys.
 */
export async function listHubApiKeys(
  session: StaffSession,
): Promise<HubApiKey[]> {
  const tenantId = session.tenantId;

  return withTenant(tenantId, (tx) =>
    tx.apiKey.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        prefix: true,
        scopes: true,
        isActive: true,
        lastUsedAt: true,
        expiresAt: true,
        createdAt: true,
      },
    }),
  );
}

/**
 * The webhook endpoints.
 *
 * The encrypted secret is reduced to a boolean here, inside the function,
 * so it never leaves this module.
 */
export async function listHubEndpoints(
  session: StaffSession,
): Promise<HubEndpoint[]> {
  const tenantId = session.tenantId;

  const rows = await withTenant(tenantId, (tx) =>
    tx.webhookEndpoint.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        url: true,
        events: true,
        isActive: true,
        createdAt: true,
        secretEncrypted: true,
        deliveries: {
          select: { status: true },
        },
      },
    }),
  );

  return rows.map((row) => ({
    id: row.id,
    url: row.url,
    events: row.events,
    isActive: row.isActive,
    createdAt: row.createdAt,
    signed: Boolean(row.secretEncrypted),
    deliveries: row.deliveries.length,
    failedDeliveries: row.deliveries.filter((d) => d.status === "failed").length,
  }));
}

/**
 * The recent delivery attempts.
 *
 * These are the rows that answer "why is my integration not receiving
 * anything" — the status, the response code and the error the receiver
 * produced. Without them an endpoint list is a screen that cannot answer
 * the only support question this feature generates.
 */
export async function listHubDeliveries(
  session: StaffSession,
  limit = 50,
): Promise<HubDelivery[]> {
  const tenantId = session.tenantId;

  const rows = await withTenant(tenantId, (tx) =>
    tx.webhookDelivery.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        endpointId: true,
        event: true,
        status: true,
        attempts: true,
        responseCode: true,
        error: true,
        createdAt: true,
        endpoint: { select: { url: true } },
      },
    }),
  );

  return rows.map((row) => ({
    id: row.id,
    endpointId: row.endpointId,
    endpointUrl: row.endpoint.url,
    event: row.event,
    status: row.status,
    attempts: row.attempts,
    responseCode: row.responseCode,
    error: row.error,
    createdAt: row.createdAt,
  }));
}

/**
 * How many deliveries each endpoint has made, and how many of them failed.
 *
 * A count of "zero deliveries" on an endpoint that has been there for a
 * week means something is wrong with the subscription, and a count of
 * "forty deliveries, four failed" means something is wrong with the
 * receiver. The two are different problems and the number says which.
 */
export async function hubTotals(
  session: StaffSession,
): Promise<{ keys: number; activeKeys: number; endpoints: number; deliveries: number; failed: number }> {
  const tenantId = session.tenantId;

  return withTenant(tenantId, async (tx) => {
    const [keys, activeKeys, endpoints, deliveries, failed] = await Promise.all([
      tx.apiKey.count({ where: { tenantId } }),
      tx.apiKey.count({ where: { tenantId, isActive: true } }),
      tx.webhookEndpoint.count({ where: { tenantId } }),
      tx.webhookDelivery.count({ where: { tenantId } }),
      tx.webhookDelivery.count({ where: { tenantId, status: "failed" } }),
    ]);

    return { keys, activeKeys, endpoints, deliveries, failed };
  });
}
