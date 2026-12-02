import { z } from "zod";
import { auth0 } from "@/lib/auth0";
import { json } from "@/lib/http";
import { getPrisma } from "@/lib/db";
import { Auth0IdentityConflict, ensureAuth0Identity, normaliseEmail } from "@/lib/identity";
import { normalisePhone } from "@/lib/phone";

export const dynamic = "force-dynamic";

const Body = z.object({
  phone: z.string().trim(),
});

/**
 * Save the phone number a person signs up with.
 *
 * Auth0 does not hold a phone number, and M-Pesa payment confirmations
 * need one. The sign-in bridge sends a person here before they reach
 * the console, and the number is stored in canonical form so it matches
 * the handset on a payment callback.
 *
 * Only a verified Auth0 session may attach a number to an identity.
 */
export async function POST(request: Request) {
  const auth = await auth0.getSession();
  const user = auth?.user;
  if (!user?.email || !user.sub || !user.email_verified) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body", message: "The body must be JSON" }, { status: 400 });
  }

  const parsed = Body.safeParse(body);
  const digits = parsed.success ? parsed.data.phone.replace(/\D/g, "") : "";
  if (!parsed.success || digits.length < 9 || digits.length > 15) {
    return json(
      { error: "invalid_request", message: "That phone number does not look right." },
      { status: 400 },
    );
  }

  const email = normaliseEmail(user.email);
  let identityId: string;
  try {
    identityId = await ensureAuth0Identity({
      auth0UserId: user.sub,
      email,
      fullName: user.name ?? email,
    });
  } catch (error) {
    if (error instanceof Auth0IdentityConflict) {
      return json({ error: "identity_conflict", message: error.message }, { status: 409 });
    }
    throw error;
  }

  await getPrisma().identity.update({
    where: { id: identityId },
    data: { phone: normalisePhone(parsed.data.phone) },
  });

  return json({ ok: true });
}
