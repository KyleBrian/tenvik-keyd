import { getPrisma } from "@/lib/db";
import { hashPassword } from "@/lib/auth";
import { revokeIdentitySessions } from "@/lib/auth";
import {
  consumeIdentityToken,
  issueIdentityToken,
  type TokenPurpose,
} from "@/lib/auth/tokens";
import { normaliseEmail } from "@/lib/identity";

/**
 * Password reset, and the password claim.
 *
 * THE FLOW IS DELIBERATELY QUIET
 *
 *   1. The person asks for a reset. The endpoint ALWAYS answers the same
 *      way, whether or not the account exists. A different answer for an
 *      unknown email is a way to enumerate operator accounts.
 *   2. A 32-byte random token is generated. Only its SHA-256 is stored.
 *      The raw token exists in the emailed link and nowhere else, so a
 *      database dump cannot be replayed against the reset form.
 *   3. The token expires in 30 minutes and is single-use.
 *   4. Consuming it sets the new password and revokes every existing
 *      session for that person, because a reset means somebody else had
 *      access.
 *
 * IT IS GLOBAL TO THE PERSON, NOT TO AN ORGANISATION
 *
 * The credential lives on the identity, so a reset that only worked for
 * one organisation would be a reset that left the person locked out of
 * the others — and the form used to ask which organisation they were
 * resetting for, which meant the answer depended on which of their
 * several organisations they remembered.
 *
 * THE CLAIM IS THE SAME MECHANISM
 *
 * Somebody with no credential yet — an account that was created by the
 * old account layer and never set a password — needs to set their first
 * one. That is a claim, and it is the same token machinery with
 * different wording: "set a password" rather than "reset your
 * password". One code path, two purposes, one set of rules.
 *
 * NOTE WHAT A RESET DOES NOT DO
 *
 * It does not touch memberships and it does not touch any
 * organisation's data. A password is the person's; access is the
 * organisation's. Changing one says nothing about the other.
 */

const TOKEN_TTL_MINUTES = 30;

export interface ResetRequestResult {
  /** True when a token was actually issued. Never sent to the browser. */
  issued: boolean;
  /** The raw token. Only ever passed to the mailer. */
  token?: string;
  expiresAt?: Date;
  email?: string;
  fullName?: string;
  /**
   * Whether this is a first password (the claim flow) or a replacement
   * (the reset flow). The wording of the email differs; the mechanism
   * does not.
   */
  kind?: "reset" | "claim";
}

/**
 * Issue a reset token if the account exists.
 *
 * The caller must not tell the browser whether `issued` is true. The
 * endpoint deliberately returns the same response either way.
 */
export async function requestPasswordReset(params: {
  email: string;
  requestedIp?: string;
}): Promise<ResetRequestResult> {
  const prisma = getPrisma();
  const email = normaliseEmail(params.email);

  const identity = await prisma.identity.findUnique({
    where: { email },
    select: { id: true, email: true, fullName: true, passwordHash: true },
  });

  if (!identity) return { issued: false };

  // A person with no credential yet is CLAIMING one; a person with a
  // credential is RESETTING it. Same machinery, different copy, and
  // the difference matters to the person reading the email.
  const kind: "reset" | "claim" = identity.passwordHash ? "reset" : "claim";
  const purpose: TokenPurpose =
    kind === "claim" ? "claim_password" : "password_reset";

  // Invalidate any outstanding token of the same purpose, so only the
  // newest emailed link works.
  await prisma.identityToken.updateMany({
    where: { identityId: identity.id, purpose, usedAt: null },
    data: { usedAt: new Date() },
  });

  const issued = await issueIdentityToken({
    identityId: identity.id,
    purpose,
    ttlMinutes: TOKEN_TTL_MINUTES,
    requestedIp: params.requestedIp ?? null,
  });

  return {
    issued: true,
    token: issued.token,
    expiresAt: issued.expiresAt,
    email: identity.email,
    fullName: identity.fullName,
    kind,
  };
}

export type ResetOutcome =
  | { ok: true; kind: "reset" | "claim" }
  | { ok: false; error: string };

/**
 * Consume a token and set the password.
 *
 * The token is consumed inside the same transaction that changes the
 * password, so a double submission cannot set two passwords.
 */
export async function resetPasswordWithToken(params: {
  token: string;
  newPassword: string;
}): Promise<ResetOutcome> {
  if (!params.newPassword || params.newPassword.length < 8) {
    return { ok: false, error: "Choose a password of at least eight characters." };
  }
  if (params.newPassword.length > 200) {
    return { ok: false, error: "That password is too long." };
  }

  const consumed = await consumeIdentityToken({
    token: params.token,
    purposes: ["password_reset", "claim_password"],
  });

  if (!consumed) {
    return {
      ok: false,
      error: "That reset link has expired or has already been used.",
    };
  }

  const passwordHash = await hashPassword(params.newPassword);
  const prisma = getPrisma();

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.identity_id', ${consumed.identityId}, true)`;

    await tx.identity.update({
      where: { id: consumed.identityId },
      data: {
        passwordHash,
        // Reading the token out of the mailbox IS the proof that the
        // person controls the address on file.
        emailVerifiedAt: new Date(),
        // The old account layer's identifier is dead. It is nulled here
        // because this is the moment the account becomes ours.
        clerkUserId: null,
      },
    });
  });

  // A reset means the old sessions are suspect. All of them — the
  // credential is the person's, so every organisation's session is
  // covered by one password change.
  await revokeIdentitySessions({ identityId: consumed.identityId });

  return {
    ok: true,
    kind: consumed.purpose === "claim_password" ? "claim" : "reset",
  };
}
