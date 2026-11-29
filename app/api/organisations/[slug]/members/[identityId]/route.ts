/**
 * One member of an organisation.
 *
 * PATCH — change their role, or hand the organisation over.
 * DELETE — take them out.
 *
 * THE LAST ADMINISTRATOR
 *
 * An organisation with no administrator is an organisation nobody can
 * administer: nobody can invite anybody, nobody can change anybody's
 * role, and nobody can archive it. So the last administrator cannot be
 * demoted and cannot be removed, and the check is here rather than in
 * the caller — because every path that changes a role goes through
 * here, and a check that lives in one caller is a check the next
 * caller forgets.
 *
 * REVOKING KILLS THEIR SESSIONS
 *
 * Deleting the membership and the staff row is not enough on its own:
 * a session that is still alive is a session that still works. The
 * sessions pinned to this organisation are revoked with them. Their
 * sessions in OTHER organisations are not — a person removed from one
 * ISP has not been signed out of the platform.
 */

import { z } from "zod";
import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { can, STAFF_ROLES } from "@/lib/routes";
import type { StaffRole } from "@/lib/routes";
import { membershipForSlug } from "@/lib/organisations";
import { countAdministrators, removeFromOrganisation } from "@/lib/identity";
import { audit, organisationContext, writeAudit } from "@/lib/audit";
import { getPrisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const PatchBody = z.object({
  role: z.string().trim().optional(),
  action: z.literal("transfer").optional(),
  toIdentityId: z.string().uuid().optional(),
});

export async function PATCH(
  request: Request,
  {
    params,
  }: { params: Promise<{ slug: string; identityId: string }> },
) {
  const session = await apiIdentity();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const { slug, identityId } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body", message: "The body must be JSON" }, { status: 400 });
  }

  const parsed = PatchBody.safeParse(body);
  if (!parsed.success) {
    return json(
      { error: "invalid_request", message: "That request is not valid." },
      { status: 400 },
    );
  }

  const membership = await membershipForSlug(session.identityId, slug);
  if (!membership) {
    return json(
      { error: "forbidden", message: "You are not a member of that organisation." },
      { status: 403 },
    );
  }

  if (!can(membership.role as StaffRole, "manageStaff")) {
    return json(
      { error: "forbidden", message: "You may not manage members here." },
      { status: 403 },
    );
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: membership.tenantId,
  });
  if (limited) return limited;

  const prisma = getPrisma();

  // -------------------------------------------------------------------------
  // Ownership transfer.
  // -------------------------------------------------------------------------
  if (parsed.data.action === "transfer") {
    const target = parsed.data.toIdentityId;
    if (!target) {
      return json(
        { error: "invalid_request", message: "Choose who takes over." },
        { status: 400 },
      );
    }

    const targetMembership = await prisma.tenantMembership.findUnique({
      where: { identityId_tenantId: { identityId: target, tenantId: membership.tenantId } },
      select: { id: true, role: true },
    });

    if (!targetMembership) {
      return json(
        { error: "invalid_request", message: "They are not a member of this organisation." },
        { status: 400 },
      );
    }

    // The new administrator, and the old one steps down to manager so
    // there is exactly one administrator at the end of it.
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${membership.tenantId}, true)`;

      await tx.tenantMembership.update({
        where: { id: targetMembership.id },
        data: { role: "admin" },
      });

      await tx.tenantMembership.update({
        where: {
          identityId_tenantId: {
            identityId: session.identityId,
            tenantId: membership.tenantId,
          },
        },
        data: { role: "manager" },
      });

      await tx.staffUser.updateMany({
        where: { identityId: target, tenantId: membership.tenantId },
        data: { role: "admin" },
      });

      await tx.staffUser.updateMany({
        where: { identityId: session.identityId, tenantId: membership.tenantId },
        data: { role: "manager" },
      });

      await writeAudit(
        tx,
        organisationContext({
          identityId: session.identityId,
          email: session.email,
          role: membership.role,
          tenantId: membership.tenantId,
          request,
        }),
        "member.role_changed",
        "tenant_membership",
        target,
        { after: { role: "admin", transferred: true } },
      );
    });

    return json({ ok: true, transferredTo: target });
  }

  // -------------------------------------------------------------------------
  // A role change.
  // -------------------------------------------------------------------------
  const role = parsed.data.role;
  if (!role || !STAFF_ROLES.includes(role as StaffRole)) {
    return json(
      { error: "invalid_request", message: "That role does not exist." },
      { status: 400 },
    );
  }

  const targetMembership = await prisma.tenantMembership.findUnique({
    where: {
      identityId_tenantId: { identityId, tenantId: membership.tenantId },
    },
    select: { id: true, role: true },
  });

  if (!targetMembership) {
    return json(
      { error: "not_found", message: "They are not a member of this organisation." },
      { status: 404 },
    );
  }

  // The last administrator cannot be demoted.
  if (
    targetMembership.role === "admin" &&
    role !== "admin" &&
    (await countAdministrators(membership.tenantId)) <= 1
  ) {
    return json(
      {
        error: "conflict",
        message:
          "They are the only administrator. Give the organisation to somebody else first.",
      },
      { status: 409 },
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${membership.tenantId}, true)`;

    await tx.tenantMembership.update({
      where: { id: targetMembership.id },
      data: { role },
    });

    await tx.staffUser.updateMany({
      where: { identityId, tenantId: membership.tenantId },
      data: { role },
    });

    await writeAudit(
      tx,
      organisationContext({
        identityId: session.identityId,
        email: session.email,
        role: membership.role,
        tenantId: membership.tenantId,
        request,
      }),
      "member.role_changed",
      "tenant_membership",
      identityId,
      { before: { role: targetMembership.role }, after: { role } },
    );
  });

  return json({ ok: true, role });
}

export async function DELETE(
  request: Request,
  {
    params,
  }: { params: Promise<{ slug: string; identityId: string }> },
) {
  const session = await apiIdentity();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const { slug, identityId } = await params;

  const membership = await membershipForSlug(session.identityId, slug);
  if (!membership) {
    return json(
      { error: "forbidden", message: "You are not a member of that organisation." },
      { status: 403 },
    );
  }

  if (!can(membership.role as StaffRole, "manageStaff")) {
    return json(
      { error: "forbidden", message: "You may not manage members here." },
      { status: 403 },
    );
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: membership.tenantId,
  });
  if (limited) return limited;

  const prisma = getPrisma();

  const targetMembership = await prisma.tenantMembership.findUnique({
    where: {
      identityId_tenantId: { identityId, tenantId: membership.tenantId },
    },
    select: { id: true, role: true },
  });

  if (!targetMembership) {
    return json(
      { error: "not_found", message: "They are not a member of this organisation." },
      { status: 404 },
    );
  }

  // The last administrator cannot be removed.
  if (
    targetMembership.role === "admin" &&
    (await countAdministrators(membership.tenantId)) <= 1
  ) {
    return json(
      {
        error: "conflict",
        message:
          "They are the only administrator. Give the organisation to somebody else first.",
      },
      { status: 409 },
    );
  }

  // Revoking is deleting the membership and the staff row. It is NOT
  // changing a password — the credential belongs to the person, and it
  // is the same in every organisation they are in.
  await removeFromOrganisation({
    identityId,
    tenantId: membership.tenantId,
  });

  // The removal is written after the removal, in its own transaction —
  // the membership is gone, and the audit row is the record that it was
  // there and who took it away.
  await audit(
    organisationContext({
      identityId: session.identityId,
      email: session.email,
      role: membership.role,
      tenantId: membership.tenantId,
      request,
    }),
    "member.removed",
    "tenant_membership",
    identityId,
    { before: { role: targetMembership.role } },
  );

  return json({ ok: true, removed: identityId });
}
