import { z } from "zod";
import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { platformContext } from "@/lib/audit";
import { countAdministrators, membershipFor, removeFromOrganisation } from "@/lib/identity";

export const dynamic = "force-dynamic";

const Body = z.object({
  tenantId: z.string().uuid(),
});

/**
 * Leave an organisation.
 *
 * THE CREDENTIAL IS NOT TOUCHED
 *
 * The password belongs to the person, and it is the same in every
 * organisation they are in. Leaving one organisation does not change
 * it, and it does not affect the others.
 *
 * What is removed is the MEMBERSHIP — the thing that granted access —
 * and the staff row with it. The sessions pinned to that organisation
 * die with them; their sessions elsewhere do not.
 *
 * THE LAST ADMINISTRATOR CANNOT LEAVE
 *
 * An organisation with no administrator is an organisation nobody can
 * administer. So the last one has to hand it to somebody else first.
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
      { error: "invalid_request", message: "Which organisation?" },
      { status: 400 },
    );
  }

  const limited = await limit(request, BUDGETS.general, {
    identityId: session.identityId,
  });
  if (limited) return limited;

  const membership = await membershipFor(
    session.identityId,
    parsed.data.tenantId,
  );

  if (!membership || membership.status !== "active") {
    return json(
      { error: "not_found", message: "You are not a member of that organisation." },
      { status: 404 },
    );
  }

  if (
    membership.role === "admin" &&
    (await countAdministrators(parsed.data.tenantId)) <= 1
  ) {
    return json(
      {
        error: "conflict",
        message:
          "You are the only administrator. Give the organisation to somebody else first.",
      },
      { status: 409 },
    );
  }

  await removeFromOrganisation({
    identityId: session.identityId,
    tenantId: parsed.data.tenantId,
  });

  const { platformAudit } = await import("@/lib/audit");
  await platformAudit(
    platformContext(session.identityId, session.email, request),
    "account.left_organisation",
    "tenant_membership",
    parsed.data.tenantId,
  );

  return json({ ok: true, left: parsed.data.tenantId });
}
