/**
 * Archive or restore an organisation.
 *
 * A SOFT delete, deliberately.
 *
 * Archiving stops the work and keeps the record: the members lose the
 * console and the organisation stops appearing as a place to do things,
 * but its sites, subscribers, invoices, payments and ledger entries
 * stay exactly where they are.
 *
 * A hard delete would destroy a billing history. An ISP's ledger is
 * what it is audited against — by the tax authority, by its own
 * directors, by the people who need to know what was owed in March.
 * Destroying it because somebody archived the organisation would be a
 * decision no platform should make on a person's behalf.
 *
 * Unarchiving is one column, and it is what makes this a soft delete
 * rather than a slow one.
 */

import { z } from "zod";
import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { can } from "@/lib/routes";
import type { StaffRole } from "@/lib/routes";
import { membershipForSlug } from "@/lib/organisations";
import { archiveOrganisation, restoreOrganisation } from "@/lib/organisations";
import { audit, organisationContext } from "@/lib/audit";

export const dynamic = "force-dynamic";

const Body = z.object({
  action: z.enum(["archive", "restore"]),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const session = await apiIdentity();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const { slug } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body", message: "The body must be JSON" }, { status: 400 });
  }

  const parsed = Body.safeParse(body);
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
      { error: "forbidden", message: "You may not manage this organisation." },
      { status: 403 },
    );
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: membership.tenantId,
  });
  if (limited) return limited;

  if (parsed.data.action === "archive") {
    await archiveOrganisation(membership.tenantId);
  } else {
    await restoreOrganisation(membership.tenantId);
  }

  // Archiving and restoring are recorded, because both are decisions
  // about an organisation's future and both are questions somebody asks
  // later.
  await audit(
    organisationContext({
      identityId: session.identityId,
      email: session.email,
      role: membership.role,
      tenantId: membership.tenantId,
      request,
    }),
    parsed.data.action === "archive"
      ? "organisation.archived"
      : "organisation.restored",
    "tenant",
    membership.tenantId,
    { after: { action: parsed.data.action } },
  );

  return json({ ok: true, action: parsed.data.action, tenantId: membership.tenantId });
}
