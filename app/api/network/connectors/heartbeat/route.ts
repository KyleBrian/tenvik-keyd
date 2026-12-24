import { z } from "zod";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  readNetworkConnectorBearer,
  withNetworkConnector,
} from "@/lib/network/connector/auth";

export const dynamic = "force-dynamic";

const HeartbeatBody = z.object({
  version: z.string().trim().min(1).max(64).optional(),
}).strict();

export async function POST(request: Request) {
  const limited = await limit(request, BUDGETS.general, {});
  if (limited) return limited;

  const token = readNetworkConnectorBearer(request);
  if (!token) return json({ error: "unauthorised" }, { status: 401 });

  const parsed = HeartbeatBody.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return json({ error: "invalid_request" }, { status: 400 });
  }

  const heartbeat = await withNetworkConnector(token, async (tx, connector) => {
    const now = new Date();
    const updated = await tx.networkConnector.updateMany({
      where: {
        id: connector.id,
        tenantId: connector.tenantId,
        status: { not: "revoked" },
        revokedAt: null,
        tokenExpiresAt: { gt: now },
      },
      data: {
        status: "online",
        lastSeenAt: now,
        lastError: null,
        ...(parsed.data.version ? { version: parsed.data.version } : {}),
      },
    });

    if (updated.count !== 1) return null;

    return {
      connectorId: connector.id,
      status: "online" as const,
      serverTime: now.toISOString(),
      pollAfterSeconds: 5,
    };
  });

  if (!heartbeat) return json({ error: "unauthorised" }, { status: 401 });
  return json(heartbeat);
}
