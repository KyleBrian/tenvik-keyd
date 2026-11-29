import { z } from "zod";
import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { platformContext } from "@/lib/audit";
import { getPrisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const Body = z.object({
  /** Revoke one session. */
  sessionId: z.string().uuid().optional(),
  /** Revoke every other session. */
  all: z.boolean().optional(),
});

/**
 * The sessions belonging to this person.
 *
 * GET   — list them.
 * DELETE — revoke one, or all the others.
 *
 * A session is a row in the database, which is what makes it
 * revocable: a stateless token cannot be killed before it expires.
 * Revoking one here kills it immediately, on the next request that
 * presents it.
 *
 * The current session is never revoked by "all" — signing somebody out
 * of the page they are standing on is not what they asked for.
 */
export async function GET() {
  const session = await apiIdentity();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const sessions = await getPrisma().session.findMany({
    where: { identityId: session.identityId, revokedAt: null },
    select: {
      id: true,
      tenantId: true,
      userAgent: true,
      ipAddress: true,
      createdAt: true,
      expiresAt: true,
    },
    orderBy: { createdAt: "desc" },
  });

  return json({
    sessions: sessions.map((row) => ({
      id: row.id,
      tenantId: row.tenantId,
      userAgent: row.userAgent,
      ipAddress: row.ipAddress,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      current: row.id === session.sessionId,
    })),
  });
}

export async function DELETE(request: Request) {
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
      { error: "invalid_request", message: "That request is not valid." },
      { status: 400 },
    );
  }

  const limited = await limit(request, BUDGETS.general, {
    identityId: session.identityId,
  });
  if (limited) return limited;

  const prisma = getPrisma();

  if (parsed.data.all) {
    const result = await prisma.session.updateMany({
      where: {
        identityId: session.identityId,
        revokedAt: null,
        NOT: { id: session.sessionId },
      },
      data: { revokedAt: new Date() },
    });

    await auditRevocation(session.identityId, session.email, request, result.count);

    return json({ ok: true, revoked: result.count });
  }

  if (!parsed.data.sessionId) {
    return json(
      { error: "invalid_request", message: "Which session?" },
      { status: 400 },
    );
  }

  // Only the person's own sessions, and never the one they are using.
  const result = await prisma.session.updateMany({
    where: {
      id: parsed.data.sessionId,
      identityId: session.identityId,
      revokedAt: null,
      NOT: { id: session.sessionId },
    },
    data: { revokedAt: new Date() },
  });

  await auditRevocation(session.identityId, session.email, request, result.count);

  return json({ ok: true, revoked: result.count });
}

async function auditRevocation(
  identityId: string,
  email: string,
  request: Request,
  count: number,
) {
  if (count === 0) return;

  const { platformAudit } = await import("@/lib/audit");
  await platformAudit(
    platformContext(identityId, email, request),
    "account.session_revoked",
    "session",
    null,
    { after: { revoked: count } },
  );
}
