/**
 * The organisations the signed-in person belongs to.
 *
 * The console's switcher reads this. It returns the person's OWN
 * organisations and nothing else — no tenant's data, no other people's
 * memberships, and no indication of which organisations exist beyond
 * the ones this person is in.
 *
 * It is reachable by a session with no organisation in it, because that
 * is the state a new signup is in and the switcher has to be able to
 * say "you have no organisations" rather than failing.
 */

import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { organisationsFor } from "@/lib/identity";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await apiIdentity();
  if (!session) {
    return json({ organisations: [] });
  }

  const limited = await limit(request, BUDGETS.general, {
    identityId: session.identityId,
  });
  if (limited) return limited;

  const organisations = await organisationsFor(session.identityId);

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
