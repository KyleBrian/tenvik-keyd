/**
 * The organisations the signed-in person belongs to.
 *
 * The console's switcher reads this. It returns the person's OWN
 * organisations and nothing else — no tenant's data, no other people's
 * memberships, and no indication of which organisations exist beyond
 * the ones this person is in.
 *
 * The person must be signed in. A request without a session gets an
 * empty list rather than a 401, because the switcher renders on every
 * console page and a hard failure would break the shell for a person
 * who is simply looking at a public part of the site.
 */

import { json } from "@/lib/http";
import { apiStaff } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { organisationsForSession } from "@/lib/identity";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ organisations: [] });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const organisations = await organisationsForSession(
    session.staffUserId,
    session.tenantId,
  );

  return json({
    organisations: organisations.map((organisation) => ({
      tenantId: organisation.tenantId,
      name: organisation.tenantName,
      slug: organisation.tenantSlug,
      role: organisation.role,
      lastUsedAt: organisation.lastUsedAt,
      /** True for the organisation the session is currently in. */
      current: organisation.tenantId === session.tenantId,
    })),
  });
}
