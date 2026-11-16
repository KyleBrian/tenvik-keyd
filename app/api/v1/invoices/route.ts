/**
 * GET /api/v1/invoices — what has been billed, and what has been paid.
 *
 * `status` filters, because the two questions an integrator actually asks are
 * "what is still owed" and "what has been settled", and a client that has to
 * pull every invoice to answer either one is a client that will time out on an
 * operator with two years of history.
 *
 * `from` and `to` filter on the issue date, ISO-8601. Both are optional and
 * both are validated: an unparseable date is a 400 with a sentence, not a
 * silently ignored parameter that returns everything.
 */
import { json } from "@/lib/http";
import { verifyApiKey } from "@/lib/api-keys";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const STATUSES = new Set(["draft", "open", "paid", "void", "overdue"]);

export async function GET(request: Request) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const check = await verifyApiKey(request, "invoices:read");
  if (!check.ok) {
    return json({ error: check.reason }, { status: check.status });
  }

  const url = new URL(request.url);

  const requestedLimit = Number(url.searchParams.get("limit") ?? DEFAULT_LIMIT);
  const take = Number.isFinite(requestedLimit)
    ? Math.min(Math.max(Math.trunc(requestedLimit), 1), MAX_LIMIT)
    : DEFAULT_LIMIT;
  const skip = Math.max(Number(url.searchParams.get("offset") ?? 0) || 0, 0);

  const status = url.searchParams.get("status");
  if (status && !STATUSES.has(status)) {
    return json(
      { error: `status must be one of: ${[...STATUSES].join(", ")}` },
      { status: 400 },
    );
  }

  const fromRaw = url.searchParams.get("from");
  const toRaw = url.searchParams.get("to");
  const from = fromRaw ? new Date(fromRaw) : null;
  const to = toRaw ? new Date(toRaw) : null;
  if (from && Number.isNaN(from.getTime())) {
    return json({ error: "from must be an ISO-8601 date" }, { status: 400 });
  }
  if (to && Number.isNaN(to.getTime())) {
    return json({ error: "to must be an ISO-8601 date" }, { status: 400 });
  }

  const where = {
    ...(status ? { status } : {}),
    ...(from || to
      ? {
          issuedAt: {
            ...(from ? { gte: from } : {}),
            ...(to ? { lte: to } : {}),
          },
        }
      : {}),
  };

  const result = await withTenant(check.identity.tenantId, async (tx) => {
    const [total, invoices] = await Promise.all([
      tx.invoice.count({ where }),
      tx.invoice.findMany({
        where,
        orderBy: { issuedAt: "desc" },
        take,
        skip,
        select: {
          id: true,
          number: true,
          status: true,
          issuedAt: true,
          dueAt: true,
          paidAt: true,
          subtotalMinor: true,
          vatMinor: true,
          totalMinor: true,
          currency: true,
          customer: {
            select: { id: true, accountNumber: true, fullName: true },
          },
        },
      }),
    ]);

    return { total, invoices };
  });

  return json({
    data: result.invoices,
    pagination: { total: result.total, limit: take, offset: skip },
  });
}
