import { z } from "zod";
import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { platformContext } from "@/lib/audit";
import { consumeIdentityToken } from "@/lib/auth/tokens";
import { normaliseEmail } from "@/lib/identity";
import { getPrisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const Body = z.object({
  token: z.string().trim().min(10),
});

/**
 * Confirm an email address change.
 *
 * The token proves control of BOTH addresses — it was sent to each of
 * them — so consuming it is proof enough to move the address.
 *
 * The new address is normalised before it is written, so a change to
 * "Aisha@Example.com" cannot create a second identity.
 */
export async function POST(request: Request) {
  const session = await apiIdentity();
  if (!session) {
    return json(
      { error: "unauthorised", message: "Sign in to confirm the change." },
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
      { error: "invalid_request", message: "That link is incomplete." },
      { status: 400 },
    );
  }

  const consumed = await consumeIdentityToken({
    token: parsed.data.token,
    purposes: ["change_email"],
  });

  if (!consumed) {
    return json(
      { error: "invalid_token", message: "That link has expired or has already been used." },
      { status: 400 },
    );
  }

  // The token belongs to whoever it was issued for. Accepting somebody
  // else's token would move somebody else's account.
  if (consumed.identityId !== session.identityId) {
    return json(
      { error: "forbidden", message: "That link is not for this account." },
      { status: 403 },
    );
  }

  const nextEmail = normaliseEmail(consumed.payload ?? "");

  if (!nextEmail || !nextEmail.includes("@")) {
    return json(
      { error: "invalid_token", message: "That link is not valid." },
      { status: 400 },
    );
  }

  const prisma = getPrisma();

  // An address that already has an account cannot be moved to. It is
  // two people with one address, and the platform will not merge them
  // by itself.
  const taken = await prisma.identity.findFirst({
    where: { email: nextEmail, NOT: { id: consumed.identityId } },
    select: { id: true },
  });

  if (taken) {
    return json(
      {
        error: "conflict",
        message: "That address already has an account. Contact support.",
      },
      { status: 409 },
    );
  }

  await prisma.identity.update({
    where: { id: consumed.identityId },
    data: {
      email: nextEmail,
      // The token was read out of the new mailbox, so the new address
      // is now a proven one.
      emailVerifiedAt: new Date(),
    },
  });

  await audit(
    platformContext(consumed.identityId, nextEmail, request),
    "account.email_changed",
    "identity",
    consumed.identityId,
    { after: { email: nextEmail } },
  );

  return json({ ok: true, email: nextEmail });
}

async function audit(
  context: ReturnType<typeof platformContext>,
  action: string,
  entity: string,
  entityId?: string | null,
  payload?: { after?: unknown },
) {
  const { platformAudit } = await import("@/lib/audit");
  await platformAudit(context, action, entity, entityId, payload);
}
