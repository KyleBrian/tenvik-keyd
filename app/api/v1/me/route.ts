/**
 * GET /api/v1/me — what this key is, and what it may do.
 *
 * The first call any integration makes. It answers three questions an
 * integrator has on day one: is my key valid, which operator does it belong
 * to, and which scopes did I actually get. Without it the first real call
 * fails with a 403 and the integrator has to guess which of those three is
 * wrong.
 */
import { json } from "@/lib/http";
import { verifyApiKey } from "@/lib/api-keys";
import { getPrisma } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const check = await verifyApiKey(request);
  if (!check.ok) {
    return json({ error: check.reason }, { status: check.status });
  }

  const tenant = await getPrisma().tenant.findUnique({
    where: { id: check.identity.tenantId },
    select: { name: true, slug: true },
  });

  return json({
    key: {
      id: check.identity.keyId,
      name: check.identity.name,
      scopes: check.identity.scopes,
    },
    organisation: {
      name: tenant?.name ?? null,
      slug: tenant?.slug ?? null,
    },
    api: { version: "v1" },
  });
}
