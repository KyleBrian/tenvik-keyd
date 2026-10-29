import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { getPrisma } from "@/lib/db";
import { hashPassword } from "@/lib/auth";

/**
 * Password reset.
 *
 * The flow is deliberately quiet:
 *
 *   1. The person asks for a reset. The endpoint ALWAYS answers the same
 *      way, whether or not the account exists. A different answer for a
 *      unknown email is a way to enumerate operator accounts.
 *   2. A 32-byte random token is generated. Only its SHA-256 is stored. The
 *      raw token exists in the emailed link and nowhere else, so a database
 *      dump cannot be replayed against the reset form.
 *   3. The token expires in 30 minutes and is single-use.
 *   4. Consuming it sets the new password and revokes every existing session
 *      for that user, because a reset means somebody else had access.
 *
 * Tokens are scoped to a tenant, because a staff email is unique per
 * operator and not globally. The reset form therefore asks for the
 * organisation, exactly like the sign-in form does.
 */

const TOKEN_TTL_MINUTES = 30;

export function hashResetToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Constant-time comparison, so a timing side channel cannot find a hash. */
export function resetTokenMatches(token: string, storedHash: string): boolean {
  const candidate = Buffer.from(hashResetToken(token), "hex");
  const stored = Buffer.from(storedHash, "hex");
  if (candidate.length !== stored.length) return false;
  return timingSafeEqual(candidate, stored);
}

export interface ResetRequestResult {
  /** True when a token was actually issued. Never sent to the browser. */
  issued: boolean;
  /** The raw token. Only ever passed to the mailer. */
  token?: string;
  expiresAt?: Date;
  email?: string;
  fullName?: string;
}

/**
 * Issue a reset token if the account exists.
 *
 * The caller must not tell the browser whether `issued` is true. The
 * endpoint deliberately returns the same response either way.
 */
export async function requestPasswordReset(params: {
  tenantSlug: string;
  email: string;
  requestedIp?: string;
}): Promise<ResetRequestResult> {
  const prisma = getPrisma();
  const email = params.email.trim().toLowerCase();

  const tenant = await prisma.tenant.findUnique({
    where: { slug: params.tenantSlug.trim() },
    select: { id: true },
  });
  if (!tenant) return { issued: false };

  const user = await prisma.staffUser.findFirst({
    where: { tenantId: tenant.id, email, status: "active" },
    select: { id: true, email: true, fullName: true },
  });
  if (!user) return { issued: false };

  // Invalidate any outstanding token for this user, so only the newest
  // emailed link works.
  await prisma.passwordResetToken.updateMany({
    where: { staffUserId: user.id, usedAt: null },
    data: { usedAt: new Date() },
  });

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MINUTES * 60 * 1000);

  await prisma.passwordResetToken.create({
    data: {
      tenantId: tenant.id,
      staffUserId: user.id,
      tokenHash: hashResetToken(token),
      expiresAt,
      requestedIp: params.requestedIp ?? null,
    },
  });

  return {
    issued: true,
    token,
    expiresAt,
    email: user.email,
    fullName: user.fullName,
  };
}

export type ResetOutcome =
  | { ok: true }
  | { ok: false; error: string };

/**
 * Consume a token and set a new password.
 *
 * The token is consumed inside the same transaction that changes the
 * password, so a double submission cannot set two passwords.
 */
export async function resetPasswordWithToken(params: {
  tenantSlug: string;
  token: string;
  newPassword: string;
}): Promise<ResetOutcome> {
  if (!params.newPassword || params.newPassword.length < 8) {
    return { ok: false, error: "Choose a password of at least eight characters." };
  }
  if (params.newPassword.length > 200) {
    return { ok: false, error: "That password is too long." };
  }

  const prisma = getPrisma();
  const tenant = await prisma.tenant.findUnique({
    where: { slug: params.tenantSlug.trim() },
    select: { id: true },
  });
  if (!tenant) return { ok: false, error: "That reset link is not valid." };

  const records = await prisma.passwordResetToken.findMany({
    where: {
      tenantId: tenant.id,
      usedAt: null,
      expiresAt: { gt: new Date() },
    },
    select: { id: true, staffUserId: true, tokenHash: true },
  });

  const match = records.find((record) =>
    resetTokenMatches(params.token, record.tokenHash),
  );
  if (!match) {
    return {
      ok: false,
      error: "That reset link has expired or has already been used.",
    };
  }

  const passwordHash = await hashPassword(params.newPassword);

  await prisma.$transaction(async (tx) => {
    const consumed = await tx.passwordResetToken.updateMany({
      where: { id: match.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    // Somebody else consumed it first.
    if (consumed.count === 0) {
      throw new Error("RESET_ALREADY_USED");
    }

    await tx.staffUser.update({
      where: { id: match.staffUserId },
      data: { passwordHash },
    });

    // A reset means the old sessions are suspect.
    await tx.session.updateMany({
      where: { staffUserId: match.staffUserId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });

  return { ok: true };
}
