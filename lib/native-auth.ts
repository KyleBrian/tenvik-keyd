import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { withIdentity, withToken, type TenantClient } from "@/lib/db";
import { sessionExpiryFrom } from "@/lib/session-policy";

const HANDOFF_PURPOSE = "native_handoff";
const HANDOFF_TTL_MS = 2 * 60 * 1000;

type NativePlatform = "desktop" | "android";

type HandoffPayload = {
  challenge: string;
  state: string;
  platform: NativePlatform;
  tenantId: string | null;
  staffUserId: string | null;
};

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function equalText(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function validPkceChallenge(value: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(value);
}

export function validNativeState(value: string): boolean {
  return /^[A-Za-z0-9_-]{32,128}$/.test(value);
}

export async function createNativeHandoff(input: {
  identityId: string;
  challenge: string;
  state: string;
  platform: NativePlatform;
  tenantId: string | null;
  staffUserId: string | null;
}): Promise<string> {
  const code = randomBytes(32).toString("base64url");
  const now = new Date();

  await withIdentity(input.identityId, async (tx) => {
    await tx.identityToken.create({
      data: {
        identityId: input.identityId,
        purpose: HANDOFF_PURPOSE,
        tokenHash: sha256(code),
        payload: JSON.stringify({
          challenge: input.challenge,
          state: input.state,
          platform: input.platform,
          tenantId: input.tenantId,
          staffUserId: input.staffUserId,
        } satisfies HandoffPayload),
        expiresAt: new Date(now.getTime() + HANDOFF_TTL_MS),
      },
    });
  });

  return code;
}

export async function exchangeNativeHandoff(input: {
  code: string;
  verifier: string;
  state: string;
  userAgent: string | null;
  ipAddress: string | null;
}): Promise<{ token: string; expiresAt: Date; tenantId: string | null } | null> {
  return exchangeNativeHandoffWith(input, withToken);
}

/**
 * Atomically consumes a short-lived handoff code and creates a fresh,
 * revocable Tenvik session. The raw session token is returned only once to
 * the native client over HTTPS; only its SHA-256 hash is stored in Postgres.
 */
type NativeTokenRunner = <T>(tokenHash: string, fn: (tx: TenantClient) => Promise<T>) => Promise<T>;

export async function exchangeNativeHandoffWith(input: {
  code: string;
  verifier: string;
  state: string;
  userAgent: string | null;
  ipAddress: string | null;
}, runWithToken: NativeTokenRunner): Promise<{ token: string; expiresAt: Date; tenantId: string | null } | null> {
  if (
    !/^[A-Za-z0-9_-]{43,128}$/.test(input.code) ||
    !/^[A-Za-z0-9._~-]{43,128}$/.test(input.verifier) ||
    !validNativeState(input.state)
  ) {
    return null;
  }

  const challenge = createHash("sha256")
    .update(input.verifier)
    .digest("base64url");
  const tokenHash = sha256(input.code);
  const now = new Date();

  return runWithToken(tokenHash, async (tx) => {
    const handoff = await tx.identityToken.findFirst({
      where: {
        tokenHash,
        purpose: HANDOFF_PURPOSE,
        usedAt: null,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      select: {
        id: true,
        identityId: true,
        payload: true,
      },
    });

    if (!handoff?.payload) return null;

    // The identity-token policy proves possession of the one-time code.
    // Once its owner is known, set the identity context before checking the
    // person's organisation membership under the platform RLS policies.
    await tx.$queryRaw`SELECT set_config('app.identity_id', ${handoff.identityId}, true)`;

    let payload: HandoffPayload;
    try {
      payload = JSON.parse(handoff.payload) as HandoffPayload;
    } catch {
      return null;
    }

    if (
      !validPkceChallenge(payload.challenge) ||
      !validNativeState(payload.state) ||
      !equalText(payload.challenge, challenge) ||
      !equalText(payload.state, input.state) ||
      !["desktop", "android"].includes(payload.platform)
    ) {
      return null;
    }

    // Claim the code inside the same transaction as session creation.
    const consumed = await tx.identityToken.updateMany({
      where: {
        id: handoff.id,
        tokenHash,
        purpose: HANDOFF_PURPOSE,
        usedAt: null,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      data: { usedAt: now },
    });
    if (consumed.count !== 1) return null;

    if (payload.tenantId && payload.staffUserId) {
      // staff_users remains tenant-scoped even though it is not forced.
      // Re-establish the selected tenant context before its active-membership
      // recheck and before creating the matching console session.
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${payload.tenantId}, true)`;

      const [staff, membership, tenant] = await Promise.all([
        tx.staffUser.findFirst({
          where: {
            id: payload.staffUserId,
            identityId: handoff.identityId,
            tenantId: payload.tenantId,
            status: "active",
          },
          select: { id: true },
        }),
        tx.tenantMembership.findUnique({
          where: {
            identityId_tenantId: {
              identityId: handoff.identityId,
              tenantId: payload.tenantId,
            },
          },
          select: { status: true },
        }),
        tx.tenant.findUnique({
          where: { id: payload.tenantId },
          select: { status: true },
        }),
      ]);

      if (!staff || membership?.status !== "active" || tenant?.status !== "active") {
        return null;
      }
    } else if (payload.tenantId || payload.staffUserId) {
      return null;
    }

    const sessionToken = randomBytes(32).toString("base64url");
    const expiresAt = sessionExpiryFrom();

    await tx.session.create({
      data: {
        tokenHash: sha256(sessionToken),
        identityId: handoff.identityId,
        tenantId: payload.tenantId,
        staffUserId: payload.staffUserId,
        platform: payload.platform,
        userAgent: input.userAgent,
        ipAddress: input.ipAddress,
        expiresAt,
      },
    });

    return {
      token: sessionToken,
      expiresAt,
      tenantId: payload.tenantId,
    };
  });
}
