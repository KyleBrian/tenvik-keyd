import { randomUUID } from "node:crypto";
import { z } from "zod";
import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { platformContext } from "@/lib/audit";
import { normaliseEmail } from "@/lib/identity";
import {
  issueIdentityToken,
  revokePendingEmailChangeTokens,
} from "@/lib/auth/tokens";
import { sendMail, emailChangeEmail } from "@/lib/mailer";
import { getPrisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const Body = z.object({
  email: z.string().trim().email().max(254),
});

/**
 * Start a two-mailbox email change.
 *
 * The current and proposed addresses receive different random tokens with
 * different purposes. Both proofs carry the same unguessable changeId, so
 * proofs from separate requests cannot be combined.
 */
export async function POST(request: Request) {
  const session = await apiIdentity();
  if (!session) return json({ error: "unauthorised" }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body", message: "The body must be JSON" }, { status: 400 });
  }

  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    return json({ error: "invalid_request", message: "Enter a valid email address." }, { status: 400 });
  }

  const limited = await limit(request, BUDGETS.forgotPassword, {});
  if (limited) return limited;

  const prisma = getPrisma();
  const identity = await prisma.identity.findUnique({
    where: { id: session.identityId },
    select: { id: true, email: true, fullName: true },
  });
  if (!identity) return json({ error: "unauthorised" }, { status: 401 });

  const nextEmail = normaliseEmail(parsed.data.email);
  if (nextEmail === identity.email) return json({ ok: true, sent: true });

  const taken = await prisma.identity.findUnique({
    where: { email: nextEmail },
    select: { id: true },
  });

  if (!taken) {
    // A newer request invalidates every uncompleted older request.
    await revokePendingEmailChangeTokens(identity.id);

    const changeId = randomUUID();
    const payload = JSON.stringify({ changeId, currentEmail: identity.email, nextEmail });
    const [oldProof, newProof] = await Promise.all([
      issueIdentityToken({
        identityId: identity.id,
        purpose: "change_email_old",
        payload,
        ttlMinutes: 30,
        requestedIp: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      }),
      issueIdentityToken({
        identityId: identity.id,
        purpose: "change_email_new",
        payload,
        ttlMinutes: 30,
        requestedIp: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      }),
    ]);

    const oldUrl = new URL("/account/email", request.url);
    oldUrl.searchParams.set("token", oldProof.token);
    const newUrl = new URL("/account/email", request.url);
    newUrl.searchParams.set("token", newProof.token);

    const [oldMail, newMail] = await Promise.all([
      sendMail(emailChangeEmail({
        to: identity.email,
        fullName: identity.fullName,
        currentEmail: identity.email,
        nextEmail,
        confirmUrl: oldUrl.toString(),
        expiresAt: oldProof.expiresAt,
        mailbox: "current",
      })),
      sendMail(emailChangeEmail({
        to: nextEmail,
        fullName: identity.fullName,
        currentEmail: identity.email,
        nextEmail,
        confirmUrl: newUrl.toString(),
        expiresAt: newProof.expiresAt,
        mailbox: "new",
      })),
    ]);

    // If delivery to either mailbox failed, do not report successful delivery.
    if (oldMail.status !== "sent" || newMail.status !== "sent") {
      return json({
        error: "email_delivery_incomplete",
        message: "We could not deliver both verification emails. Check the addresses or try again.",
      }, { status: 503 });
    }
  }

  const { audit } = await import("@/lib/audit");
  await audit(
    platformContext(identity.id, identity.email, request),
    "account.email_change_requested",
    "identity",
    identity.id,
    { after: { requested: nextEmail } },
  );

  return json({ ok: true, sent: true });
}
