import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { auditContext } from "@/lib/audit";
import { validateAccessPassword } from "@/lib/access-accounts";
import {
  deleteAccessAccount,
  disableAccessAccount,
  enableAccessAccount,
  reprovisionAccessAccount,
  resetAccessPassword,
  revealAccessPassword,
} from "@/lib/access-account-writer";

export const dynamic = "force-dynamic";

/**
 * The actions on one access account.
 *
 * Every one of them is a POST that names the account and the action, and
 * every one of them reports what actually happened — including the parts
 * that did not work. A platform that says "done" when the router could not
 * be reached is a platform the operator stops trusting.
 *
 *   reset-password   a new password, generated or typed, and the account is
 *                    pushed out again. The new password is returned once.
 *   disable          the account cannot connect. The subscriber keeps the
 *                    plan and the bill.
 *   enable           the account can connect again.
 *   delete           the credentials are removed. The subscriber, the plan
 *                    and the billing stay.
 *   re-provision     the account is pushed onto the network again.
 *   reveal           the current password is read back, for the customer
 *                    who has lost it.
 *
 * REVEAL IS THE ONE THAT READS A SECRET
 *
 * It is limited to the two roles that manage subscribers, and it is
 * written to the audit log, because "who read this customer's password"
 * is a question an operator has to be able to answer.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await apiPermission("manageSubscribers");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await params;
  const form = await request.formData();
  const action = String(form.get("action") ?? "").trim();
  const actor = {
    session: auth.session,
    audit: auditContext(auth.session, request),
  };

  switch (action) {
    case "reset-password": {
      const typed = String(form.get("password") ?? "");
      if (typed.length > 0) {
        const checked = validateAccessPassword(typed);
        if (!checked.ok) {
          return json({ error: checked.error }, { status: 400 });
        }
      }

      const outcome = await resetAccessPassword({
        tenantId: auth.session.tenantId,
        actor,
        subscriptionId: id,
        password: typed,
        routerId: String(form.get("routerId") ?? "").trim() || null,
      });

      if (!outcome.ok) {
        return json({ error: outcome.error }, { status: 400 });
      }
      return json({
        ok: true,
        action,
        // Returned once, here. The operator has to write it down or send it
        // to the subscriber now.
        password: outcome.result.password,
        detail: outcome.result.detail,
        routers: outcome.result.routers,
      });
    }

    case "disable": {
      const result = await disableAccessAccount({
        tenantId: auth.session.tenantId,
        actor,
        subscriptionId: id,
      });
      return json({ ok: result.ok, action, detail: result.detail, routers: result.routers });
    }

    case "enable": {
      const result = await enableAccessAccount({
        tenantId: auth.session.tenantId,
        actor,
        subscriptionId: id,
      });
      return json({ ok: result.ok, action, detail: result.detail, routers: result.routers });
    }

    case "delete": {
      const result = await deleteAccessAccount({
        tenantId: auth.session.tenantId,
        actor,
        subscriptionId: id,
      });
      return json({ ok: result.ok, action, detail: result.detail, routers: result.routers });
    }

    case "re-provision": {
      const result = await reprovisionAccessAccount({
        tenantId: auth.session.tenantId,
        actor,
        subscriptionId: id,
      });
      return json({ ok: result.ok, action, detail: result.detail, routers: result.routers });
    }

    case "reveal": {
      // The password is the one thing here that is a secret, so it is
      // limited to the roles that own the subscriber relationship. A
      // technician may reset a password; only an administrator or a
      // manager may read one.
      if (auth.session.role !== "admin" && auth.session.role !== "manager") {
        return json(
          {
            error:
              "Only an administrator or a manager can read a password back. " +
              "Reset it instead.",
          },
          { status: 403 },
        );
      }

      const revealed = await revealAccessPassword({
        tenantId: auth.session.tenantId,
        actor,
        subscriptionId: id,
      });

      if (!revealed.ok) {
        return json({ error: revealed.error }, { status: 400 });
      }

      return json({
        ok: true,
        action,
        username: revealed.username,
        password: revealed.password,
      });
    }

    default:
      return json({ error: "That is not something this does." }, { status: 400 });
  }
}
