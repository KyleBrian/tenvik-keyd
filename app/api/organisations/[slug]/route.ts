import { z } from "zod";
import { apiIdentity } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { can, type StaffRole } from "@/lib/routes";
import { membershipForSlug } from "@/lib/organisations";
import { audit, organisationContext } from "@/lib/audit";

export const dynamic = "force-dynamic";

const UpdateWorkspace = z.object({
  name: z.string().trim().min(2).max(120),
});

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const session = await apiIdentity();
  if (!session) return json({ error: "unauthorised" }, { status: 401 });

  const { slug } = await params;
  const membership = await membershipForSlug(session.identityId, slug);
  if (!membership) return json({ error: "not_found" }, { status: 404 });
  if (!can(membership.role as StaffRole, "manageSettings")) {
    return json({ error: "forbidden", message: "You may not change workspace settings." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body", message: "The body must be JSON." }, { status: 400 });
  }

  const parsed = UpdateWorkspace.safeParse(body);
  if (!parsed.success) {
    return json({ error: "invalid_request", message: "Enter a workspace name between 2 and 120 characters." }, { status: 400 });
  }

  const limited = await limit(request, BUDGETS.general, { tenantId: membership.tenantId });
  if (limited) return limited;

  const previous = await withTenant(membership.tenantId, (tx) =>
    tx.tenant.findUnique({ where: { id: membership.tenantId }, select: { name: true } }),
  );
  if (!previous) return json({ error: "not_found" }, { status: 404 });

  await withTenant(membership.tenantId, (tx) =>
    tx.tenant.update({
      where: { id: membership.tenantId },
      data: { name: parsed.data.name },
    }),
  );

  await audit(
    organisationContext({
      identityId: session.identityId,
      role: membership.role,
      tenantId: membership.tenantId,
      request,
    }),
    "workspace.renamed",
    "tenant",
    membership.tenantId,
    { before: { name: previous.name }, after: { name: parsed.data.name } },
  );

  return json({ ok: true, name: parsed.data.name });
}
