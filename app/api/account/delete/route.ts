import { z } from "zod";
import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { verifyPassword } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { getPrisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const Body = z.object({
  password: z.string().min(1),
});

/**
 * Delete the account.
 *
 * WHAT IT REMOVES
 *
 * The identity, its memberships, its staff rows, its sessions and its
 * tokens. What it does NOT remove is anybody else's data: the
 * organisations it belonged to keep their subscribers, their invoices
 * and their ledger, because those belong to the organisation and not to
 * the person who was working in it.
 *
 * WHY IT ASKS FOR THE PASSWORD
 *
 * Because somebody who finds an unlocked browser must not be able to
 * destroy the account. And because the password is the credential: if
 * you have it, you are the person.
 *
 * WHY IT REFUSES WHEN YOU ARE THE LAST ADMINISTRATOR
 *
 * Deleting yourself out of an organisation that has no other
 * administrator leaves an organisation nobody can administer — and
 * that administrator cannot be appointed by somebody who no longer
 * exists. So the account has to hand over first.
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
      { error: "invalid_request", message: "Enter your password." },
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

  if (!identity) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  if (!identity.passwordHash) {
    return json(
      { error: "invalid_request", message: "That account has no password." },
      { status: 400 },
    );
  }

  const ok = await verifyPassword(parsed.data.password, identity.passwordHash);
  if (!ok) {
    return json(
      { error: "forbidden", message: "That is not your password." },
      { status: 403 },
    );
  }

  // The last administrator of any organisation cannot be deleted.
  const memberships = await prisma.tenantMembership.findMany({
    where: { identityId: identity.id, status: "active" },
    select: { tenantId: true, role: true },
  });

  for (const membership of memberships) {
    if (membership.role !== "admin") continue;

    const administrators = await prisma.tenantMembership.count({
      where: { tenantId: membership.tenantId, role: "admin", status: "active" },
    });

    if (administrators <= 1) {
      return json(
        {
          error: "conflict",
          message:
            "You are the only administrator of an organisation. Give it to somebody else before deleting your account.",
        },
        { status: 409 },
      );
    }
  }

  const tenantIds = memberships.map((membership) => membership.tenantId);

  await prisma.$transaction(async (tx) => {
    await tx.session.deleteMany({ where: { identityId: identity.id } });
    await tx.identityToken.deleteMany({ where: { identityId: identity.id } });
    await tx.staffUser.deleteMany({ where: { identityId: identity.id } });
    await tx.tenantMembership.deleteMany({ where: { identityId: identity.id } });

    // The audit row is written FIRST, because the identity it names is
    // about to be deleted — and a row that names a person who no longer
    // exists is the only record that they ever did.
    await tx.auditLog.create({
      data: {
        tenantId: null,
        actorIdentityId: null,
        actorStaffId: null,
        actorRole: null,
        actorEmail: identity.email,
        action: "account.deleted",
        entity: "identity",
        entityId: identity.id,
        after: { email: identity.email, organisations: tenantIds.length },
      },
    });

    await tx.identity.delete({ where: { id: identity.id } });
  });

  // The audit row was written inside the transaction above, before the
  // identity was deleted — a row that names a person who no longer
  // exists is the only record that they ever did. Writing another one
  // here would fail: the row names the identity, and the identity is
  // gone.

  return json({ ok: true, deleted: true });
}
