/**
 * Identity tokens.
 *
 * ONE table for every token that acts on a person, because the rules
 * are the same for all of them:
 *
 *   - 32 random bytes. The raw token exists only in the link.
 *   - Only the SHA-256 is stored. A database dump cannot be replayed
 *     against the set-password form.
 *   - Single use. Consuming it marks it used, inside the same
 *     transaction that applies the effect.
 *   - Expiring.
 *
 * The purposes:
 *
 *   password_reset   The person forgot their password. Global to the
 *                    person — it sets the ONE credential on Identity.
 *   claim_password   The person has no credential yet and is setting
 *                    their first one. Same mechanism, different copy.
 *   verify_email     The person is proving they control the address on
 *                    file.
 *   change_email_old The current mailbox approves moving away from it.
 *   change_email_new The proposed mailbox proves it can receive mail.
 *                    Each proof has a distinct token and both are bound
 *                    to the same request payload.
 *
 * THE ROW-LEVEL SECURITY AROUND THEM
 *
 * identity_tokens is one of the few tables that is FORCED, because a
 * token can be scoped properly: it is presented by its hash, and the
 * hash is the secret. So the presented hash goes into app.token_hash
 * and the policy says: you may read the token whose hash you are
 * presenting, and any token belonging to the identity you are acting
 * as. Nothing else.
 */

import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { getPrisma } from "@/lib/db";

export type TokenPurpose =
  | "password_reset"
  | "claim_password"
  | "verify_email"
  | "change_email_old"
  | "change_email_new"
  | "delete_account_reauth"
  | "delete_account_confirm";

export function hashIdentityToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Constant-time comparison, so a timing side channel cannot find a hash. */
export function identityTokenMatches(
  token: string,
  storedHash: string,
): boolean {
  const candidate = Buffer.from(hashIdentityToken(token), "hex");
  const stored = Buffer.from(storedHash, "hex");
  if (candidate.length !== stored.length) return false;
  return timingSafeEqual(candidate, stored);
}

/**
 * Issue a token.
 *
 * The raw token is returned and is the caller's to deliver. It is never
 * stored, and it is never logged.
 */
export async function issueIdentityToken(params: {
  identityId: string;
  purpose: TokenPurpose;
  payload?: string | null;
  ttlMinutes: number;
  requestedIp?: string | null;
}): Promise<{ token: string; expiresAt: Date }> {
  const raw = randomBytes(32).toString("base64url");
  const tokenHash = hashIdentityToken(raw);
  const expiresAt = new Date(Date.now() + params.ttlMinutes * 60 * 1000);

  const prisma = getPrisma();

  await prisma.$transaction(async (tx) => {
    // The insert policy on identity_tokens requires the identity being
    // acted for to be the one in context.
    await tx.$queryRaw`SELECT set_config('app.identity_id', ${params.identityId}, true)`;

    await tx.identityToken.create({
      data: {
        identityId: params.identityId,
        purpose: params.purpose,
        tokenHash,
        payload: params.payload ?? null,
        expiresAt,
        requestedIp: params.requestedIp ?? null,
      },
    });
  });

  return { token: raw, expiresAt };
}

/**
 * Consume a token.
 *
 * Returns null for a token that is unknown, already used, expired, or
 * issued for a different purpose. The consumption and the effect happen
 * in ONE transaction, so a double submission cannot apply the effect
 * twice.
 */
export async function consumeIdentityToken(params: {
  token: string;
  purposes?: TokenPurpose[];
  identityId?: string;
}): Promise<{
  identityId: string;
  purpose: TokenPurpose;
  payload: string | null;
} | null> {
  const hash = hashIdentityToken(params.token);
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    // The token is looked up by the hash being presented. Nothing else
    // about identity_tokens is visible until the identity is known.
    await tx.$queryRaw`SELECT set_config('app.token_hash', ${hash}, true)`;

    const record = await tx.identityToken.findFirst({
      where: {
        tokenHash: hash,
        usedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        ...(params.purposes ? { purpose: { in: params.purposes } } : {}),
      },
      select: { id: true, identityId: true, purpose: true, payload: true },
    });

    if (!record) return null;
    // Do not burn a valid token merely because it was opened while another
    // Tenvik identity was signed in.
    if (params.identityId && record.identityId !== params.identityId) return null;

    // Now the identity is known, so the rest of the row is in reach.
    await tx.$queryRaw`SELECT set_config('app.identity_id', ${record.identityId}, true)`;

    const consumed = await tx.identityToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: new Date() },
    });

    // Somebody else consumed it first.
    if (consumed.count === 0) return null;

    return {
      identityId: record.identityId,
      purpose: record.purpose as TokenPurpose,
      payload: record.payload,
    };
  });
}

/**
 * The outstanding tokens for an identity, newest first.
 *
 * The account settings page shows them so a person can see what is
 * still live and revoke it.
 */
export async function outstandingTokens(
  identityId: string,
  purposes: TokenPurpose[],
): Promise<
  Array<{ id: string; purpose: TokenPurpose; expiresAt: Date; createdAt: Date }>
> {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.identity_id', ${identityId}, true)`;

    return tx.identityToken.findMany({
      where: { identityId, purpose: { in: purposes }, usedAt: null, revokedAt: null },
      select: { id: true, purpose: true, expiresAt: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }) as Promise<
      Array<{
        id: string;
        purpose: TokenPurpose;
        expiresAt: Date;
        createdAt: Date;
      }>
    >;
  });
}

/**
 * Revoke an outstanding token.
 *
 * Only the person's own tokens, and only the ones still live.
 */
export async function revokeIdentityToken(
  identityId: string,
  tokenId: string,
): Promise<boolean> {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.identity_id', ${identityId}, true)`;

    const result = await tx.identityToken.updateMany({
      where: { id: tokenId, identityId, usedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    return result.count > 0;
  });
}


/**
 * Check whether one half of a two-mailbox email change has already been
 * proven. The changeId in payload binds the old and new proofs to the same
 * request; an older request can never be combined with a newer one.
 */
export async function hasConsumedIdentityToken(params: {
  identityId: string;
  purpose: Extract<TokenPurpose, "change_email_old" | "change_email_new">;
  payload: string;
}): Promise<boolean> {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.identity_id', ${params.identityId}, true)`;

    const record = await tx.identityToken.findFirst({
      where: {
        identityId: params.identityId,
        purpose: params.purpose,
        payload: params.payload,
        usedAt: { not: null },
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });

    return Boolean(record);
  });
}


/** Revoke every still-live half of an older email-change request. */
export async function revokePendingEmailChangeTokens(identityId: string): Promise<void> {
  const prisma = getPrisma();

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.identity_id', ${identityId}, true)`;
    await tx.identityToken.updateMany({
      where: {
        identityId,
        purpose: { in: ["change_email_old", "change_email_new"] },
        // Revoke consumed and unconsumed proofs alike. A canceled request
        // must never be interpreted as evidence from either mailbox.
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
  });
}


/**
 * Read an already-consumed proof so the confirmation endpoint can safely
 * retry finalization if the two mailbox clicks happened concurrently.
 * This does not create or consume proof; it only reuses a valid proof that
 * was already consumed by the same identity.
 */
export async function getConsumedIdentityToken(params: {
  token: string;
  identityId: string;
  purposes: TokenPurpose[];
}): Promise<{
  identityId: string;
  purpose: TokenPurpose;
  payload: string | null;
} | null> {
  const hash = hashIdentityToken(params.token);
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.token_hash', ${hash}, true)`;
    const record = await tx.identityToken.findFirst({
      where: {
        tokenHash: hash,
        identityId: params.identityId,
        purpose: { in: params.purposes },
        usedAt: { not: null },
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { identityId: true, purpose: true, payload: true },
    });
    if (!record) return null;
    await tx.$queryRaw`SELECT set_config('app.identity_id', ${record.identityId}, true)`;
    return {
      identityId: record.identityId,
      purpose: record.purpose as TokenPurpose,
      payload: record.payload,
    };
  });
}
