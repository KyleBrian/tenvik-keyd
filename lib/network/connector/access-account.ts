/**
 * Writing a subscriber's local access account through the site connector.
 *
 * A Vercel worker cannot open a socket into a router's private LAN, so a
 * connector-bound router must never be reached with the direct RouterOS
 * client. This module owns the cloud half of that rule: it resolves the
 * binding, refuses to queue work for a connector that could not execute it,
 * and accepts a result only when RouterOS read-back matched the complete
 * desired state.
 *
 * NOTHING IS "APPLIED" UNTIL READ-BACK SAYS SO
 *
 * Queuing an operation is not permissioning a subscriber, and a lease being
 * accepted is not a confirmed write. The caller is told which of those
 * happened; only an exact read-back is reported as applied.
 */

import { createHash } from "node:crypto";
import { withTenant } from "@/lib/db";
import {
  ConnectorStoredAccessAccountResultSchema,
  accessAccountOwnershipComment,
  type AccessAccountOperationInput,
} from "./protocol";

/** First connector release that executes access-account reconciliation. */
export const ACCESS_ACCOUNT_CONNECTOR_VERSION = "1.3.0";

/** How long the cloud waits for a read-back before reporting pending. */
const READBACK_WAIT_MS = 8_000;
const READBACK_POLL_MS = 400;
/** A connector is stale when it has not checked in inside this window. */
const CONNECTOR_FRESHNESS_MS = 120_000;

export type AccessAccountState = "present" | "disabled" | "absent";

export interface AccessProfileDesired {
  name: string;
  rateLimit: string;
  sessionTimeoutSeconds: number;
  sharedUsers: number;
}

export interface AccessAccountDesired {
  tenantId: string;
  subscriptionId: string;
  nasDeviceId: string;
  accessType: "pppoe" | "hotspot";
  /** The plan profile the account points at; omitted for a pure removal. */
  profile?: AccessProfileDesired;
  account: {
    username: string;
    state: AccessAccountState;
  };
}

export type AccessAccountConnectorOutcome =
  | { status: "applied"; detail: string }
  | { status: "pending"; detail: string }
  | { status: "failed"; detail: string }
  | { status: "unmanaged"; detail: string };

/** Whether the reported connector version can execute this operation. */
export function supportsAccessAccountReconcile(version: string | null): boolean {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? "");
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (major > 1) return true;
  if (major < 1) return false;
  if (minor > 3) return true;
  return minor === 3 && patch >= 0;
}

interface BindingRow {
  connectorId: string;
  nasDeviceId: string;
  connector: {
    name: string;
    version: string | null;
    status: string;
    lastSeenAt: Date | null;
    tokenExpiresAt: Date;
    revokedAt: Date | null;
  };
}

/**
 * The connector explicitly bound to this router, when it is usable now.
 *
 * `reason` distinguishes "this router has no connector, use the direct
 * path" from "this router has one, and it cannot take the write" — the
 * second must never fall back to a cloud-side socket.
 */
async function resolveBinding(
  tenantId: string,
  nasDeviceId: string,
  now: Date,
): Promise<
  | { bound: false }
  | { bound: true; usable: true; binding: BindingRow }
  | { bound: true; usable: false; reason: string }
> {
  const binding = await withTenant(tenantId, (tx) =>
    tx.routerConnectorBinding.findFirst({
      where: { tenantId, nasDeviceId },
      select: {
        connectorId: true,
        nasDeviceId: true,
        connector: {
          select: {
            name: true,
            version: true,
            status: true,
            lastSeenAt: true,
            tokenExpiresAt: true,
            revokedAt: true,
          },
        },
      },
    }),
  );

  if (!binding) return { bound: false };

  const connector = binding.connector;
  if (connector.revokedAt !== null || connector.status === "revoked") {
    return {
      bound: true,
      usable: false,
      reason:
        "The management connector for this router has been revoked. Re-enroll it before the account can be written.",
    };
  }
  if (
    connector.status !== "online" ||
    connector.lastSeenAt === null ||
    now.getTime() - connector.lastSeenAt.getTime() > CONNECTOR_FRESHNESS_MS
  ) {
    return {
      bound: true,
      usable: false,
      reason: `${connector.name} is offline or has not checked in recently, so the account was not written to the router.`,
    };
  }
  if (connector.tokenExpiresAt <= now) {
    return {
      bound: true,
      usable: false,
      reason: `${connector.name}'s enrollment has expired. Re-enroll it to write accounts to this router.`,
    };
  }
  if (!supportsAccessAccountReconcile(connector.version)) {
    return {
      bound: true,
      usable: false,
      reason: `Connector update required: writing local access accounts needs version ${ACCESS_ACCOUNT_CONNECTOR_VERSION} or later on ${connector.name}.`,
    };
  }

  return { bound: true, usable: true, binding };
}

/**
 * A deterministic key for one desired state.
 *
 * The same desired state queued twice is one operation; a changed desired
 * state is a new one. The retry bucket lets a terminal failure be retried
 * later without wedging the subscriber behind an expired row.
 */
function idempotencyKey(desired: AccessAccountDesired, now: Date): string {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        accessType: desired.accessType,
        profile: desired.profile,
        account: desired.account,
      }),
    )
    .digest("hex")
    .slice(0, 32);
  const base = `access-account:${desired.subscriptionId}:${desired.nasDeviceId}:${fingerprint}`;
  const retryBucket = Math.floor(now.getTime() / (15 * 60 * 1000));
  return `${base}:retry:${retryBucket}`;
}

function persistedInput(desired: AccessAccountDesired): AccessAccountOperationInput {
  // No password: it is hydrated in memory by the poll endpoint.
  return {
    tenantId: desired.tenantId,
    subscriptionId: desired.subscriptionId,
    accessType: desired.accessType,
    ...(desired.profile ? { profile: desired.profile } : {}),
    account: desired.account,
  };
}

/**
 * Queue the desired state and wait briefly for the connector's read-back.
 *
 * The wait is short on purpose. Provisioning runs inside a request an
 * operator is watching, and the connector polls at least every few
 * seconds; if it has not confirmed inside the window the honest answer is
 * "queued, not confirmed", never "applied".
 */
export async function reconcileAccessAccountThroughConnector(
  desired: AccessAccountDesired,
): Promise<AccessAccountConnectorOutcome> {
  const now = new Date();
  const binding = await resolveBinding(desired.tenantId, desired.nasDeviceId, now);

  if (!binding.bound) {
    return {
      status: "unmanaged",
      detail: "This router has no management connector bound.",
    };
  }
  if (!binding.usable) {
    return { status: "failed", detail: binding.reason };
  }

  const input = persistedInput(desired);
  const key = idempotencyKey(desired, now);

  await withTenant(desired.tenantId, (tx) =>
    tx.networkConnectorOperation.createMany({
      data: [
        {
          tenantId: desired.tenantId,
          connectorId: binding.binding.connectorId,
          nasDeviceId: desired.nasDeviceId,
          operation: "router.access-account.reconcile",
          input,
          status: "pending",
          idempotencyKey: key,
          maxAttempts: 3,
          expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
        },
      ],
      skipDuplicates: true,
    }),
  );

  const operation = await withTenant(desired.tenantId, (tx) =>
    tx.networkConnectorOperation.findFirst({
      where: { tenantId: desired.tenantId, idempotencyKey: key },
      select: { id: true, status: true, result: true, errorCode: true, expiresAt: true },
    }),
  );

  if (!operation) {
    return {
      status: "pending",
      detail: "The account change was queued, but its operation could not be read back yet.",
    };
  }

  const deadline = now.getTime() + READBACK_WAIT_MS;
  let current = operation;

  while (Date.now() < deadline) {
    if (current.status === "succeeded") {
      return verifyReadback(desired, current.id, current.result);
    }
    if (current.status === "failed" || current.status === "cancelled") {
      return {
        status: "failed",
        detail: `${binding.binding.connector.name} could not apply the account change (${current.errorCode ?? "unknown_error"}).`,
      };
    }
    if (current.expiresAt <= new Date()) {
      return {
        status: "failed",
        detail: `${binding.binding.connector.name} did not apply the account change before the operation expired.`,
      };
    }

    await new Promise((resolve) => setTimeout(resolve, READBACK_POLL_MS));

    const refreshed = await withTenant(desired.tenantId, (tx) =>
      tx.networkConnectorOperation.findFirst({
        where: { tenantId: desired.tenantId, id: operation.id },
        select: { id: true, status: true, result: true, errorCode: true, expiresAt: true },
      }),
    );
    if (!refreshed) break;
    current = refreshed;
  }

  return {
    status: "pending",
    detail: `The account change was queued for ${binding.binding.connector.name} and has not been confirmed by RouterOS read-back yet.`,
  };
}

/**
 * Accept a stored result only when every field the platform asked for came
 * back exactly. A partial or mismatched read-back is a failure, not a
 * success with a note attached.
 */
function verifyReadback(
  desired: AccessAccountDesired,
  operationId: string,
  result: unknown,
): AccessAccountConnectorOutcome {
  const parsed = ConnectorStoredAccessAccountResultSchema.safeParse(result);
  if (!parsed.success || parsed.data.operationId !== operationId) {
    return {
      status: "failed",
      detail: "The connector returned an invalid account read-back.",
    };
  }

  const data = parsed.data.data;

  if (data.accessType !== desired.accessType) {
    return {
      status: "failed",
      detail: "The connector confirmed the wrong access type.",
    };
  }

  if (desired.profile) {
    if (
      data.profile === null ||
      data.profile.name !== desired.profile.name ||
      data.profile.rateLimit !== desired.profile.rateLimit ||
      data.profile.sessionTimeoutSeconds !== desired.profile.sessionTimeoutSeconds ||
      data.profile.sharedUsers !== desired.profile.sharedUsers
    ) {
      return {
        status: "failed",
        detail:
          "The router's profile did not match the requested name, rate limit, timeout or shared-user count.",
      };
    }
  }

  if (desired.account.state === "absent") {
    return data.account === null
      ? {
          status: "applied",
          detail: "The local account was removed and its absence confirmed by read-back.",
        }
      : {
          status: "failed",
          detail: "The connector left a Tenvik-owned account on the router after removal.",
        };
  }

  const account = data.account;
  if (!account) {
    // Nothing on the router to switch off is the same outcome the direct
    // path reports: the subscriber does not have a local login here.
    if (desired.account.state === "disabled") {
      return {
        status: "applied",
        detail: "The router had no such local account, so there was nothing to switch off.",
      };
    }
    return {
      status: "failed",
      detail: "The connector reported success without a read-back of the account.",
    };
  }

  const expectedComment = accessAccountOwnershipComment(
    desired.tenantId,
    desired.subscriptionId,
  );
  const expectedDisabled = desired.account.state === "disabled";

  if (
    account.username !== desired.account.username ||
    account.comment !== expectedComment ||
    account.disabled !== expectedDisabled
  ) {
    return {
      status: "failed",
      detail:
        "The router's account did not match the requested username, rate state or ownership marker.",
    };
  }

  return {
    status: "applied",
    detail:
      desired.account.state === "disabled"
        ? "The local account was switched off and confirmed by RouterOS read-back."
        : "The local account was written and confirmed by RouterOS read-back.",
  };
}

/**
 * Does this subscriber's account live on the router?
 *
 * "Automatic" is not a fourth authority: it resolves to one of the two.
 * The answer is the one the provisioning path will act on, so the refusal
 * and the write cannot disagree about it.
 */
export function needsLocalAccountWrite(
  authority: "freeradius" | "router_local" | null,
  targetKind: "router" | "freeradius" | "none",
): boolean {
  if (targetKind === "none") return false;
  if (targetKind === "router") return true;
  return authority === "router_local";
}

/** A router whose connector cannot write a local account, and why. */
export interface AccountWriteBlocker {
  routerId: string;
  routerName: string;
  connectorName: string;
  version: string | null;
}

/**
 * The routers that would have to take a local account, and cannot.
 *
 * This runs BEFORE a subscriber is created. Creating one that the router
 * can never accept leaves an operator with a customer who exists in the
 * platform and cannot connect, and the reason arrives as a failed job that
 * nobody is looking at. A refusal at the form is the same fact, told at a
 * moment when the operator can act on it.
 *
 * It is scoped like the access policy: one named router when there is one,
 * the site's routers, or the tenant's active routers.
 */
export async function localAccountWriteBlockers(
  tenantId: string,
  nasDeviceId: string | null,
  siteId: string | null,
): Promise<AccountWriteBlocker[]> {
  const routers = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: {
        tenantId,
        isActive: true,
        ...(nasDeviceId ? { id: nasDeviceId } : siteId ? { siteId } : {}),
      },
      select: {
        id: true,
        name: true,
        connectorBinding: {
          select: { connector: { select: { name: true, version: true } } },
        },
      },
    }),
  );

  return routers.flatMap((router) => {
    const connector = router.connectorBinding?.connector;
    if (!connector) return [];
    if (supportsAccessAccountReconcile(connector.version)) return [];
    return [
      {
        routerId: router.id,
        routerName: router.name,
        connectorName: connector.name,
        version: connector.version,
      },
    ];
  });
}
