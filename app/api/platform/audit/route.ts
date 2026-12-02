import { NextResponse } from "next/server";
import { apiIdentity } from "@/lib/auth";
import { withPlatformAdmin } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Platform-level audit events are not organisation analytics. This endpoint
 * is the only application read path for null-tenant audit records, and it
 * requires the identity to be present in the platform_admins allow-list.
 * Sensitive before/after payloads and contact details are deliberately not
 * returned.
 */
export async function GET(request: Request) {
  const session = await apiIdentity();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const limited = await limit(request, BUDGETS.general, {
    identityId: session.identityId,
  });
  if (limited) return limited;

  try {
    const events = await withPlatformAdmin(session.identityId, (tx) =>
      tx.auditLog.findMany({
        where: { tenantId: null },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: {
          id: true,
          action: true,
          entity: true,
          entityId: true,
          actorRole: true,
          actorIdentity: { select: { fullName: true } },
          createdAt: true,
        },
      }),
    );

    return NextResponse.json(
      {
        events: events.map(({ actorIdentity, ...event }) => ({
          ...event,
          actorName: actorIdentity?.fullName ?? "Deleted account or system",
        })),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof Error && error.message === "platform_admin_required") {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    throw error;
  }
}
