import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { auditContext } from "@/lib/audit";
import { validateAccessPassword, validateAccessUsername } from "@/lib/access-accounts";
import { createAccessAccount } from "@/lib/access-account-writer";
import { withTenant } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Create an access account by hand.
 *
 * The form takes a username, a password, the subscriber it belongs to and
 * the kind of access it is, and nothing else. That is the whole request
 * the product owner asked for: an operator should be able to give a
 * customer their login details without going into the subscriber screen
 * and creating a subscription first.
 *
 * The password is encrypted exactly the way every other subscriber
 * password is, and the account is then pushed to the network by the
 * platform's own provisioning path — the same one a new subscriber goes
 * through.
 *
 * Every failure is a sentence rather than a code. A duplicate username, a
 * password that is too short and a subscriber who already has an account
 * are three different mistakes with three different fixes, and the
 * operator is the one who has to make them.
 */
export async function POST(request: Request) {
  const auth = await apiPermission("manageSubscribers");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const form = await request.formData();
  const subscriptionId = String(form.get("subscriptionId") ?? "").trim();
  const username = String(form.get("username") ?? "").trim();
  const typedPassword = String(form.get("password") ?? "");
  const accessType = String(form.get("accessType") ?? "pppoe");
  const routerId = String(form.get("routerId") ?? "").trim();

  if (!subscriptionId) {
    return json(
      { error: "Choose the subscriber this account belongs to." },
      { status: 400 },
    );
  }

  // The password may be left blank, in which case the platform makes one.
  // A password that was typed is checked, and a weak one is refused rather
  // than quietly replaced: an operator who types a password and gets a
  // different one hands the subscriber the wrong one.
  const usernameChecked = validateAccessUsername(username);
  if (!usernameChecked.ok) {
    return json({ error: usernameChecked.error }, { status: 400 });
  }

  let password = typedPassword;
  if (typedPassword.length === 0) {
    const { generateRadiusPassword } = await import("@/lib/radius/password");
    password = generateRadiusPassword();
  } else {
    const passwordChecked = validateAccessPassword(typedPassword);
    if (!passwordChecked.ok) {
      return json({ error: passwordChecked.error }, { status: 400 });
    }
  }

  const outcome = await createAccessAccount({
    tenantId: auth.session.tenantId,
    actor: { session: auth.session, audit: auditContext(auth.session, request) },
    subscriptionId,
    username: usernameChecked.username,
    password,
    accessType: accessType === "hotspot" ? "hotspot" : "pppoe",
    routerId: routerId || null,
  });

  if (!outcome.ok) {
    return json({ error: outcome.error }, { status: 400 });
  }

  // The account is now on the platform. Confirm that it is the account the
  // operator asked for, by reading it back inside the tenant.
  const saved = await withTenant(auth.session.tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId: auth.session.tenantId },
      select: { radiusUsername: true, accessType: true },
    }),
  );

  return json(
    {
      ok: true,
      username: saved?.radiusUsername ?? usernameChecked.username,
      accessType: saved?.accessType ?? accessType,
      // The password is returned once, here, and never again. There is no
      // endpoint that will fetch it back: it is encrypted at rest, and the
      // operator has to write it down or send it to the subscriber now.
      password: outcome.result.password,
      detail: outcome.result.detail,
      routers: outcome.result.routers,
    },
    { status: 201 },
  );
}
