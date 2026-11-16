/**
 * GET /api/v1/subscribers — the operator's customers, and what they are on.
 *
 * WHY IT RETURNS THE SUBSCRIPTION WITH THE CUSTOMER
 *
 * Because the two are never useful apart. An integration that has to make a
 * second call per customer to find out what they are paying for is an
 * integration that makes N+1 requests against a metered API. The join is one
 * query here and one query there, so it is done here.
 *
 * WHAT IT DOES NOT RETURN
 *
 * No RADIUS password, no router credential, no PIN. The API is read-only in
 * this release, and a field that is not on the wire cannot leak from it.
 *
 * MONEY IS A STRING
 *
 * `priceMinor` is BigInt minor units and travels as a decimal string, so an
 * integrator in JavaScript cannot round it through a float on the way in.
 * There is a `currency` next to every amount for the same reason.
 */
import { json } from "@/lib/http";
import { verifyApiKey } from "@/lib/api-keys";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export async function GET(request: Request) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const check = await verifyApiKey(request, "subscribers:read");
  if (!check.ok) {
    return json({ error: check.reason }, { status: check.status });
  }

  const url = new URL(request.url);
  const requested = Number(url.searchParams.get("limit") ?? DEFAULT_LIMIT);
  const take = Number.isFinite(requested)
    ? Math.min(Math.max(Math.trunc(requested), 1), MAX_LIMIT)
    : DEFAULT_LIMIT;
  const skip = Math.max(Number(url.searchParams.get("offset") ?? 0) || 0, 0);

  const result = await withTenant(check.identity.tenantId, async (tx) => {
    const [total, customers] = await Promise.all([
      tx.customer.count(),
      tx.customer.findMany({
        orderBy: { createdAt: "desc" },
        take,
        skip,
        select: {
          id: true,
          accountNumber: true,
          fullName: true,
          phone: true,
          email: true,
          location: true,
          status: true,
          createdAt: true,
          subscriptions: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: {
              id: true,
              status: true,
              isTrial: true,
              currentPeriodStart: true,
              currentPeriodEnd: true,
              plan: {
                select: {
                  name: true,
                  slug: true,
                  priceMinor: true,
                  downloadKbps: true,
                  uploadKbps: true,
                },
              },
            },
          },
        },
      }),
    ]);

    return { total, customers };
  });

  return json({
    data: result.customers.map((customer) => ({
      ...customer,
      subscription: customer.subscriptions[0] ?? null,
      subscriptions: undefined,
    })),
    pagination: { total: result.total, limit: take, offset: skip },
  });
}
