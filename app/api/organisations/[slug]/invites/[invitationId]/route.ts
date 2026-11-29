/**
 * Revoke an outstanding invitation.
 *
 * The token stops working the moment this is called. That is the whole
 * point of keeping it revocable: a link that went to the wrong address
 * is a live credential until somebody takes it back.
 *
 * It requires the manageStaff permission, like every other change to an
 * organisation's people.
 */

import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { can } from "@/lib/routes";
import type { StaffRole } from "@/lib/routes";
import { membershipForSlug } from "@/lib/organisations";
import { revokeInvitation } from "@/lib/invitations";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  {
    params,
  }: { params: Promise<{ slug: string; invitationId: string }> },
) {
  const session = await apiIdentity();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const { slug, invitationId } = await params;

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

  const revoked = await revokeInvitation({
    tenantId: membership.tenantId,
    invitationId,
    revokedByIdentityId: session.identityId,
    revokedByEmail: session.email,
  });

  if (!revoked) {
    return json(
      { error: "not_found", message: "That invitation is not outstanding." },
      { status: 404 },
    );
  }

  return json({ ok: true, revoked: invitationId });
}
