/**
 * Accept an invitation.
 *
 * THE TOKEN AND THE SESSION, NEVER THE EMAIL
 *
 * The token is the secret. The session says who is accepting. The
 * invitation's email address is not consulted at all — not to find the
 * person, not to check that they are the right person, not to write
 * onto the membership.
 *
 * That is the whole difference between this and the model it replaces.
 * The old sign-in looped over the staff rows for an address and
 * accepted the password that matched any of them; this writes a
 * membership only for a token somebody was actually given.
 *
 * A PERSON WHO IS NOT YET A MEMBER
 *
 * The accepter is usually not in the organisation — that is what an
 * invitation is for — so this route works with a session that has no
 * organisation in it, and with a session that is in a DIFFERENT one.
 */

import { z } from "zod";
import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { acceptInvitation } from "@/lib/invitations";

export const dynamic = "force-dynamic";

const Body = z.object({
  token: z.string().trim().min(10),
});

export async function POST(request: Request) {
  const session = await apiIdentity();
  if (!session) {
    return json(
      { error: "unauthorised", message: "Sign in before accepting an invitation." },
      { status: 401 },
    );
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
      { error: "invalid_request", message: "That invitation link is incomplete." },
      { status: 400 },
    );
  }

  const limited = await limit(request, BUDGETS.acceptInvitation, {
    identityId: session.identityId,
  });
  if (limited) return limited;

  const result = await acceptInvitation({
    token: parsed.data.token,
    identityId: session.identityId,
  });

  if (!result.ok) {
    return json({ error: result.kind, message: result.error }, { status: 400 });
  }

  return json({
    ok: true,
    tenantId: result.tenantId,
    slug: result.tenantSlug,
    organisation: result.tenantName,
    role: result.role,
  });
}
