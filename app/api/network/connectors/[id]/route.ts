import { z } from "zod";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { audit, auditContext } from "@/lib/audit";
import { limit, BUDGETS } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const ConnectorId = z.string().uuid();

/** Immediate, tenant-scoped revocation. Existing bearer tokens stop working on the next request. */
export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });
  const { session } = auth;

  const limited = await limit(request, BUDGETS.general, { tenantId: session.tenantId });
  if (limited) return limited;

  const { id } = await context.params;
  if (!ConnectorId.safeParse(id).success) {
    return json({ error: "invalid_connector_id" }, { status: 400 });
  }

  const revokedAt = new Date();
  const connector = await withTenant(session.tenantId, async (tx) => {
    const existing = await tx.networkConnector.findFirst({
      where: { id, tenantId: session.tenantId },
      select: { id: true, name: true, status: true, revokedAt: true },
    });
    if (!existing) return null;
    if (existing.revokedAt) return existing;

    return tx.networkConnector.update({
      where: { id: existing.id },
      data: {
        status: "revoked",
        revokedAt,
        tokenExpiresAt: revokedAt,
      },
      select: { id: true, name: true, status: true, revokedAt: true },
    });
  });

  if (!connector) return json({ error: "connector_not_found" }, { status: 404 });

  if (!connector.revokedAt || connector.revokedAt.getTime() === revokedAt.getTime()) {
    await audit(
      auditContext(session, request),
      "router.connector_revoked",
      "network_connector",
      connector.id,
      { after: { name: connector.name, status: "revoked", revokedAt } },
    );
  }

  return json({ connector: { id: connector.id, name: connector.name, status: connector.status, revokedAt: connector.revokedAt } });
}
