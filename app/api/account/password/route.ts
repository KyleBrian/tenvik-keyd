import { z } from "zod";
import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { hashPassword, verifyPassword, revokeIdentitySessions } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { platformContext } from "@/lib/audit";
import { getPrisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const Body = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(1),
});

/**
 * Change your password.
 *
 * IT IS GLOBAL TO THE PERSON
 *
 * The credential lives on the identity, so changing it changes it
 * everywhere the person is a member. There is no per-organisation
 * password to keep in step, because there is no per-organisation
 * password.
 *
 * THE CURRENT PASSWORD IS ASKED FOR
 *
 * Somebody who finds an unlocked browser must not be able to take the
 * account over, and somebody who borrows a laptop must not be able to
 * lock the owner out. So changing the password needs the old one.
 *
 * EVERY OTHER SESSION DIES
 *
 * A password change means the old password may have been known by
 * somebody else, so every session for that person is revoked — including
 * this one, because the person is about to be asked to sign in again.
 */
export async function POST(request: Request) {
  const session = await apiIdentity();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body", message: "The body must be JSON" }, { status: 400 });
  }

  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    return json(
      { error: "invalid_request", message: "Fill in both password fields." },
      { status: 400 },
    );
  }

  if (parsed.data.newPassword.length < 8) {
    return json(
      { error: "invalid_request", message: "Choose a password of at least eight characters." },
      { status: 400 },
    );
  }

  const limited = await limit(request, BUDGETS.forgotPassword, {});
  if (limited) return limited;

  const prisma = getPrisma();

  const identity = await prisma.identity.findUnique({
    where: { id: session.identityId },
    select: { id: true, email: true, passwordHash: true },
  });

  if (!identity?.passwordHash) {
    return json(
      { error: "invalid_request", message: "That account has no password to change." },
      { status: 400 },
    );
  }

  const currentOk = await verifyPassword(
    parsed.data.currentPassword,
    identity.passwordHash,
  );

  if (!currentOk) {
    return json(
      { error: "forbidden", message: "That is not your current password." },
      { status: 403 },
    );
  }

  const passwordHash = await hashPassword(parsed.data.newPassword);

  await prisma.identity.update({
    where: { id: identity.id },
    data: { passwordHash },
  });

  await revokeIdentitySessions({ identityId: identity.id });

  const { audit } = await import("@/lib/audit");
  await audit(
    platformContext(identity.id, identity.email, request),
    "account.password_changed",
    "identity",
    identity.id,
  );

  return json({ ok: true, signedOut: true });
}
