import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { connectorPresence } from "@/lib/network/connector/presence";

export const dynamic = "force-dynamic";

/** List connector identities without ever returning their stored token hashes. */
export async function GET(request: Request) {
  const auth = await apiPermission("viewNetwork");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });
  const { session } = auth;

  const limited = await limit(request, BUDGETS.general, { tenantId: session.tenantId });
  if (limited) return limited;

  const connectors = await withTenant(session.tenantId, (tx) =>
    tx.networkConnector.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        tokenPrefix: true,
        status: true,
        tokenExpiresAt: true,
        lastSeenAt: true,
        version: true,
        revokedAt: true,
        createdAt: true,
        bindings: {
          select: {
            nasDevice: { select: { id: true, name: true, nasName: true } },
          },
        },
      },
    }),
  );

  return json({
    connectors: connectors.map((connector) => ({
      ...connector,
      // The stored status says what was true at the last check-in, so a
      // stale row would read as online. Send the presence the screens show.
      presence: connectorPresence(connector),
      routers: connector.bindings.map((binding) => binding.nasDevice),
      bindings: undefined,
    })),
  });
}

/**
 * Direct bearer-token enrollment is retired. New Windows site runtimes must
 * use the short-lived, site-scoped device authorization and setup assistant.
 */
export async function POST(request: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });
  return json({
    error: "direct_connector_enrollment_retired",
    message: "Create a short-lived setup code and exchange it in the Tenvik Windows setup assistant.",
  }, { status: 410 });
}
