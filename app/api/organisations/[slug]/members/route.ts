/**
 * The members of an organisation.
 *
 * REQUIRES A MEMBERSHIP
 *
 * The caller must be a member of the organisation named by the slug.
 * The check is made against the MEMBERSHIP, not against the session's
 * current organisation, because the platform routes are reachable by a
 * session that is in no organisation at all.
 *
 * A caller who is not a member gets a 403 that does not say whether
 * the organisation exists. "Not found" and "not for you" are the same
 * answer, because the difference between them is a list of every
 * organisation on the platform.
 *
 * MANAGING MEMBERS NEEDS manageStaff
 *
 * The permission already exists in the route registry and, before this
 * change, nothing used it. It is used here: reading the member list is
 * for members, and changing it is for the roles the registry says can.
 */

import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { can } from "@/lib/routes";
import { membershipForSlug } from "@/lib/organisations";
import { listMembers } from "@/lib/identity";
import { pendingInvitations } from "@/lib/invitations";
import type { StaffRole } from "@/lib/routes";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const session = await apiIdentity();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const { slug } = await params;

  const limited = await limit(request, BUDGETS.general, {
    identityId: session.identityId,
  });
  if (limited) return limited;

  const membership = await membershipForSlug(session.identityId, slug);
  if (!membership) {
    return json(
      { error: "forbidden", message: "You are not a member of that organisation." },
      { status: 403 },
    );
  }

  const members = await listMembers(membership.tenantId);

  // The pending invitations are staff-management information, so they
  // are only for the roles that may manage staff.
  const mayManage = can(membership.role as StaffRole, "manageStaff");
  const invitations = mayManage
    ? await pendingInvitations(membership.tenantId)
    : [];

  return json({
    organisation: {
      tenantId: membership.tenantId,
      slug: membership.tenantSlug,
      name: membership.tenantName,
    },
    yourRole: membership.role,
    canManage: mayManage,
    members: members.map((member) => ({
      identityId: member.identityId,
      email: member.email,
      fullName: member.fullName,
      role: member.role,
      status: member.status,
      lastUsedAt: member.lastUsedAt,
      joinedAt: member.joinedAt,
    })),
    invitations: invitations.map((invitation) => ({
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      createdAt: invitation.createdAt,
    })),
  });
}
