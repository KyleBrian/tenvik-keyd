/**
 * Create an invitation.
 *
 * REQUIRES manageStaff
 *
 * The permission already exists in the route registry. It is used here.
 *
 * IT DOES NOT CREATE A MEMBERSHIP
 *
 * It creates a token. The membership is written when the invitation is
 * ACCEPTED, and it is written by the same primitive that creates an
 * organisation's first membership. An invitation that had already
 * granted access would be a third way in, and there are two.
 *
 * THE ADDRESS IS WHERE THE LINK GOES
 *
 * The invitation's email address is not compared with anybody's. It is
 * not used to look anybody up, it is not written onto the membership,
 * and the person who accepts may be somebody else entirely. The token
 * is the secret and the address is the delivery.
 *
 * THE LINK IS ALWAYS RETURNED
 *
 * Even when the mail goes out, the link comes back in the response, so
 * the administrator can copy it into whatever channel they actually use.
 * A deployment with no mail provider configured still works: the link
 * is there, and the response says the mail was not sent.
 */

import { z } from "zod";
import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { can } from "@/lib/routes";
import type { StaffRole } from "@/lib/routes";
import { membershipForSlug } from "@/lib/organisations";
import { createInvitation } from "@/lib/invitations";
import { sendMail, invitationEmail } from "@/lib/mailer";
import { getPrisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const Body = z.object({
  email: z.string().trim().min(3).max(254),
  role: z.string().trim().optional(),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const session = await apiIdentity();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const { slug } = await params;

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

  const membership = await membershipForSlug(session.identityId, slug);
  if (!membership) {
    return json(
      { error: "forbidden", message: "You are not a member of that organisation." },
      { status: 403 },
    );
  }

  if (!can(membership.role as StaffRole, "manageStaff")) {
    return json(
      { error: "forbidden", message: "You may not manage members here." },
      { status: 403 },
    );
  }

  const limited = await limit(request, BUDGETS.createInvitation, {
    tenantId: membership.tenantId,
  });
  if (limited) return limited;

  const role = parsed.data.role ?? "viewer";

  const result = await createInvitation({
    tenantId: membership.tenantId,
    email: parsed.data.email,
    role,
    invitedByIdentityId: session.identityId,
  });

  if (!result.ok) {
    return json({ error: "invalid_request", message: result.error }, { status: 400 });
  }

  // The link. The token is the secret, so it is in the URL and nowhere
  // else — the raw token is never stored.
  //
  // It has to be the URL of the page that accepts it. It used to be
  // `/organisations/invitations/<token>`, and there is no such page:
  // `/organisations/[slug]` swallowed the first segment and the rest of
  // the path was ignored, so every invitation link that went out in an
  // email landed on a page that was not the invitation.
  const acceptUrl = new URL(
    `/invitations/${result.invitation.token}`,
    request.url,
  ).toString();

  const inviter = await getPrisma().identity.findUnique({
    where: { id: session.identityId },
    select: { fullName: true },
  });

  let emailSent = false;
  try {
    const delivery = await sendMail(
      invitationEmail({
        to: result.invitation.email,
        organisationName: result.invitation.tenantName,
        inviterName: inviter?.fullName ?? "A Tenvik administrator",
        acceptUrl,
        role: result.invitation.role,
        expiresAt: result.invitation.expiresAt,
      }),
    );
    emailSent = delivery.status === "sent";
  } catch (error) {
    console.error("[organisations/invites] the invitation email failed", error);
  }

  return json(
    {
      ok: true,
      invitationId: result.invitation.invitationId,
      email: result.invitation.email,
      role: result.invitation.role,
      expiresAt: result.invitation.expiresAt,
      acceptUrl,
      emailSent,
    },
    { status: 201 },
  );
}
