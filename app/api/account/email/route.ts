import { z } from "zod";
import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { platformContext } from "@/lib/audit";
import { normaliseEmail } from "@/lib/identity";
import { issueIdentityToken } from "@/lib/auth/tokens";
import { sendMail, emailChangeEmail } from "@/lib/mailer";
import { getPrisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const Body = z.object({
  email: z.string().trim().min(3).max(254),
});

/**
 * Ask to change your email address.
 *
 * THE TOKEN GOES TO BOTH ADDRESSES
 *
 * The old one and the new one. That is what makes the change safe:
 * somebody who controls only the new address cannot finish the change
 * on their own, and somebody who controls only the old address cannot
 * move the account away from its owner.
 *
 * The token is single use and expires, like every other token here.
 *
 * THE RESPONSE IS THE SAME WHATEVER HAPPENS
 *
 * Whether the address is already taken, whether the account exists —
 * the same answer. A different answer is a way to find out which
 * addresses have accounts.
 */
export async function POST(request: Request) {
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
      { error: "invalid_request", message: "Enter a valid email address." },
      { status: 400 },
    );
  }

  const limited = await limit(request, BUDGETS.forgotPassword, {});
  if (limited) return limited;

  const prisma = getPrisma();
  const identity = await prisma.identity.findUnique({
    where: { id: session.identityId },
    select: { id: true, email: true, fullName: true },
  });

  if (!identity) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const nextEmail = normaliseEmail(parsed.data.email);

  if (nextEmail === identity.email) {
    return json({ ok: true, sent: true });
  }

  // An address that already has an account cannot be moved to. It is
  // not said so — the answer is the same either way — but the change is
  // simply not issued.
  const taken = await prisma.identity.findUnique({
    where: { email: nextEmail },
    select: { id: true },
  });

  if (!taken) {
    const issued = await issueIdentityToken({
      identityId: identity.id,
      purpose: "change_email",
      payload: nextEmail,
      ttlMinutes: 30,
      requestedIp:
        request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    });

    const base = new URL("/account/email", request.url);
    base.searchParams.set("token", issued.token);

    // Both addresses. The old one so the owner knows it is happening,
    // the new one so the owner can confirm it.
    for (const to of [identity.email, nextEmail]) {
      try {
        await sendMail(
          emailChangeEmail({
            to,
            fullName: identity.fullName,
            currentEmail: identity.email,
            nextEmail,
            confirmUrl: base.toString(),
            expiresAt: issued.expiresAt,
          }),
        );
      } catch (error) {
        console.error("[account/email] the confirmation email failed", error);
      }
    }
  }

  const { audit } = await import("@/lib/audit");
  await audit(
    platformContext(identity.id, identity.email, request),
    "account.email_changed",
    "identity",
    identity.id,
    { after: { requested: nextEmail } },
  );

  return json({ ok: true, sent: true });
}
