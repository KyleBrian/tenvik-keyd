import { NextResponse } from "next/server";
import { z } from "zod";
import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { json } from "@/lib/http";
import { emitEventInTx } from "@/lib/webhooks";
import {
  disableAccessAccount,
  enableAccessAccount,
  deleteAccessAccount,
  reprovisionAccessAccount,
  resetAccessPassword,
  type AccountActor,
} from "@/lib/access-account-writer";
import {
  cancelSubscription,
  extendSubscription,
  pauseSubscription,
  resumeSubscription,
  SUSPEND_REASON,
} from "@/lib/subscriptions/lifecycle";
import { validateAccessPassword, validateAccessUsername } from "@/lib/access-accounts";

export const dynamic = "force-dynamic";

/**
 * Everything an operator can do to one subscriber's account.
 *
 * WHY THIS EXISTS
 * ---------------
 * The platform already had most of these operations — they lived in
 * `lib/access-account-writer.ts` and were reachable from the accounts
 * screen. What it did not have was a single place that answered "what can
 * I do to this account?", and the subscriber screen did none of them.
 *
 * An operator looking at a customer's profile wants to pause the line,
 * extend it, re-enable it, reset the password, or delete it, without
 * leaving the page they are on. That is this route.
 *
 * THE ACTIONS
 * -----------
 *   edit      — the details of the account: name, contact, where it is,
 *               which site, which package.
 *   pause     — take it out of service and remember WHY.
 *   resume    — put it back.
 *   extend    — give them more paid days.
 *   refresh   — push the account onto the network again.
 *   password  — set a new PPPoE password.
 *   staff     — mark the account as staff, so it is not billed.
 *   delete    — remove the account and cancel the subscription.
 *
 * PAUSE IS NOT SUSPEND
 * --------------------
 * A pause is the operator's decision and it survives a payment. A
 * suspension for non-payment is undone by the customer paying. Both leave
 * the subscriber unable to log in, and confusing the two means a customer
 * on holiday gets cut off because their bill was paid early, or a customer
 * who owes money keeps their access because an operator paused them.
 */

/** The details of an account. Everything here is optional: a blank field
 *  is left alone, not cleared, so a form that does not carry a field does
 *  not wipe it. */
const EditBody = z.object({
  firstName: z.string().trim().max(120).optional(),
  lastName: z.string().trim().max(120).optional(),
  fullName: z.string().trim().min(1).max(240).optional(),
  phone: z
    .string()
    .trim()
    .regex(/^254\d{9}$/, "Phone must be E.164, e.g. 254712345009")
    .optional()
    .or(z.literal("")),
  email: z.string().trim().email().optional().or(z.literal("")),
  location: z.string().trim().max(240).optional(),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  kraPin: z.string().trim().max(64).optional(),
  siteId: z.string().uuid().optional().or(z.literal("")),
  connectionType: z
    .enum(["fiber", "wireless", "fixed_wireless", "hotspot"])
    .optional()
    .or(z.literal("")),
  radiusUsername: z.string().trim().min(1).max(64).optional(),
  authAuthority: z.enum(["automatic", "freeradius", "router_local"]).optional(),
});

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
  const actor = { session: auth.session, audit: auditContext(auth.session, request) };

  switch (action) {
    case "edit": {
      return editSubscription(auth.session.tenantId, id, form, actor);
    }

    case "pause": {
      const note = String(form.get("note") ?? "").trim() || null;

      // The decision is recorded first, in the platform's own transaction.
      // The network teardown follows, and it can fail honestly — but the
      // platform must never believe the account is still in service.
      const paused = await withTenant(auth.session.tenantId, async (tx) => {
        const result = await pauseSubscription(tx, {
          subscriptionId: id,
          tenantId: auth.session.tenantId,
          reason: SUSPEND_REASON.operatorPause,
          note,
        });
        await emitEventInTx(tx, auth.session.tenantId, "subscriber.suspended", {
          subscriptionId: id,
          reason: SUSPEND_REASON.operatorPause,
          note,
        });
        return result;
      });

      // Then the network: out of FreeRADIUS and off the routers.
      const disabled = await disableAccessAccount({
        tenantId: auth.session.tenantId,
        actor,
        subscriptionId: id,
      });

      await audit(
        actor.audit,
        "subscriber.suspended",
        "subscription",
        id,
        { after: { reason: SUSPEND_REASON.operatorPause, note } },
      );

      return json({
        ok: true,
        action,
        status: paused.status,
        detail:
          "The account is paused. It stays paused even if the customer pays — " +
          "only the operator takes it off hold.",
        network: disabled.detail,
        routers: disabled.routers,
      });
    }

    case "resume": {
      // Re-enabling and extending are separate decisions, but an operator
      // who wants both should not have to make them in two round trips and
      // remember which order they went in. An optional number of days on
      // the resume does both.
      const extraDays = Number.parseInt(
        String(form.get("extendDays") ?? "").trim(),
        10,
      );
      const alsoExtend = Number.isInteger(extraDays) && extraDays !== 0;

      const resumed = await withTenant(auth.session.tenantId, async (tx) => {
        const result = await resumeSubscription(tx, {
          subscriptionId: id,
          tenantId: auth.session.tenantId,
        });

        if (!result.ok) return result;

        if (alsoExtend) {
          await extendSubscription(tx, {
            subscriptionId: id,
            tenantId: auth.session.tenantId,
            days: extraDays,
          });
          await audit(
            actor.audit,
            "subscription.extended",
            "subscription",
            id,
            { after: { days: extraDays, withResume: true } },
          );
        }

        await emitEventInTx(tx, auth.session.tenantId, "subscription.resumed", {
          subscriptionId: id,
        });
        return result;
      });

      if (!resumed.ok) {
        return json(
          { error: "Only an account paused by an operator can be re-enabled here. Expired, cancelled, and payment-suspended accounts must follow their own recovery flow." },
          { status: 409 },
        );
      }

      // Back onto the network: FreeRADIUS and the routers.
      const enabled = await enableAccessAccount({
        tenantId: auth.session.tenantId,
        actor,
        subscriptionId: id,
      });

      await audit(actor.audit, "subscription.resumed", "subscription", id, {
        after: { status: resumed.status },
      });

      return json({
        ok: enabled.ok,
        action,
        status: resumed.status,
        detail:
          enabled.detail +
          (alsoExtend ? ` The paid period was also extended by ${extraDays} days.` : ""),
        routers: enabled.routers,
      });
    }

    case "extend": {
      const days = Number.parseInt(String(form.get("days") ?? ""), 10);
      if (!Number.isInteger(days) || days === 0) {
        return json(
          { error: "An extension must be a whole number of days." },
          { status: 400 },
        );
      }

      const extended = await withTenant(auth.session.tenantId, async (tx) =>
        extendSubscription(tx, {
          subscriptionId: id,
          tenantId: auth.session.tenantId,
          days,
        }),
      );

      await audit(
        actor.audit,
        "subscription.extended",
        "subscription",
        id,
        { after: { days, currentPeriodEnd: extended.currentPeriodEnd.toISOString() } },
      );

      return json({
        ok: true,
        action,
        detail: `The paid period now ends on ${extended.currentPeriodEnd
          .toISOString()
          .slice(0, 10)}.`,
        currentPeriodEnd: extended.currentPeriodEnd.toISOString(),
      });
    }

    case "refresh": {
      // The same provisioning the platform does on its own, run again on
      // demand: attributes projected, FreeRADIUS rewritten, the router's
      // copy switched back on.
      const result = await reprovisionAccessAccount({
        tenantId: auth.session.tenantId,
        actor,
        subscriptionId: id,
      });

      return json({
        ok: result.ok,
        action,
        detail: result.detail,
        routers: result.routers,
      });
    }

    case "password": {
      const typed = String(form.get("password") ?? "");
      if (typed.length > 0) {
        const checked = validateAccessPassword(typed);
        if (!checked.ok) {
          return json({ error: checked.error }, { status: 400 });
        }
      }

      const result = await resetAccessPassword({
        tenantId: auth.session.tenantId,
        actor,
        subscriptionId: id,
        password: typed,
        routerId: String(form.get("routerId") ?? "").trim() || null,
      });

      if (!result.ok) {
        return json({ error: result.error }, { status: 400 });
      }

      return json({
        ok: true,
        action,
        // Returned once. The operator has to write it down or send it to
        // the subscriber now — there is no endpoint that reads it back.
        password: result.result.password,
        detail: result.result.detail,
        routers: result.result.routers,
      });
    }

    case "account-number": {
      // The number the customer pays with.
      //
      // It is the account reference on a paybill, so changing it means
      // telling the customer — and it is the one field on the account that
      // a typo in makes money go to the wrong place.
      //
      // It does NOT change the PPPoE username. That is a separate thing the
      // customer was given when the account was opened, and breaking their
      // login because a bill reference was corrected would be a cruel way
      // to fix a typo.
      const requested = String(form.get("accountNumber") ?? "").trim();
      if (!requested) {
        return json(
          { error: "An account number cannot be empty." },
          { status: 400 },
        );
      }

      const result = await withTenant(auth.session.tenantId, async (tx) => {
        const subscription = await tx.subscription.findFirst({
          where: { id, tenantId: auth.session.tenantId },
          select: { customerId: true },
        });
        if (!subscription) return { error: "That subscriber was not found." };

        const clash = await tx.customer.findFirst({
          where: {
            tenantId: auth.session.tenantId,
            accountNumber: requested,
            NOT: { id: subscription.customerId },
          },
          select: { id: true },
        });
        if (clash) {
          return { error: "That account number is already in use." };
        }

        const before = await tx.customer.update({
          where: { id: subscription.customerId },
          data: { accountNumber: requested },
          select: { accountNumber: true },
        });

        await emitEventInTx(tx, auth.session.tenantId, "subscriber.updated", {
          subscriptionId: id,
          customerId: subscription.customerId,
          accountNumber: requested,
        });

        return { accountNumber: before.accountNumber };
      });

      if ("error" in result && result.error) {
        return json({ error: result.error }, { status: 400 });
      }

      await audit(
        actor.audit,
        "subscriber.updated",
        "customer",
        id,
        { after: { accountNumber: result.accountNumber } },
      );

      return json({
        ok: true,
        action,
        accountNumber: result.accountNumber,
        detail: `The account number is now ${result.accountNumber}. Tell the customer — that is the number they pay with. The PPPoE username has not changed.`,
      });
    }

    case "staff": {
      const isStaff = form.get("isStaff") === "1" || form.get("isStaff") === "true";

      const customer = await withTenant(auth.session.tenantId, async (tx) => {
        const subscription = await tx.subscription.findFirst({
          where: { id, tenantId: auth.session.tenantId },
          select: { customerId: true },
        });
        if (!subscription) return null;

        return tx.customer.update({
          where: { id: subscription.customerId },
          data: { isStaff },
          select: { id: true, isStaff: true, fullName: true },
        });
      });

      if (!customer) {
        return json({ error: "That subscriber was not found." }, { status: 404 });
      }

      await audit(
        actor.audit,
        "subscriber.updated",
        "customer",
        customer.id,
        { after: { isStaff } },
      );

      return json({
        ok: true,
        action,
        isStaff,
        detail: isStaff
          ? `${customer.fullName} is now a staff account. It stays on the network and is no longer billed.`
          : `${customer.fullName} is no longer a staff account, so they will be billed from now on.`,
      });
    }

    case "delete": {
      // The credentials go and the service ends. The customer, their
      // invoices and their payment history stay — deleting a subscriber is
      // a decision about a person, and it is not this button.
      const removed = await deleteAccessAccount({
        tenantId: auth.session.tenantId,
        actor,
        subscriptionId: id,
      });

      const cancelled = await withTenant(auth.session.tenantId, async (tx) =>
        cancelSubscription(tx, {
          subscriptionId: id,
          tenantId: auth.session.tenantId,
          reason: "operator_deleted",
        }),
      );

      await audit(
        actor.audit,
        "subscription.cancelled",
        "subscription",
        id,
        { after: { status: cancelled.status } },
      );

      return json({
        ok: true,
        action,
        status: cancelled.status,
        detail:
          "The account was removed from the network and the subscription was cancelled. " +
          "The customer, their invoices and their payment history were kept.",
        network: removed.detail,
        routers: removed.routers,
      });
    }

    default:
      return json(
        {
          error: `Unknown action "${action}".`,
          actions: [
            "edit",
            "pause",
            "resume",
            "extend",
            "refresh",
            "password",
            "staff",
            "account-number",
            "delete",
          ],
        },
        { status: 400 },
      );
  }
}

/**
 * Edit the details of an account.
 *
 * The form is allowed to carry only some of the fields. A field that is
 * absent is left alone; a field that is present and empty is cleared. That
 * distinction is the difference between "the operator did not fill this
 * field in" and "the operator emptied this field".
 */
async function editSubscription(
  tenantId: string,
  subscriptionId: string,
  form: FormData,
  actor: AccountActor,
) {
  const raw = {
    firstName: optionalText(form, "firstName"),
    lastName: optionalText(form, "lastName"),
    fullName: optionalText(form, "fullName"),
    phone: optionalText(form, "phone"),
    email: optionalText(form, "email"),
    location: optionalText(form, "location"),
    latitude: optionalNumber(form, "latitude"),
    longitude: optionalNumber(form, "longitude"),
    kraPin: optionalText(form, "kraPin"),
    siteId: optionalText(form, "siteId"),
    connectionType: optionalText(form, "connectionType"),
    radiusUsername: optionalText(form, "radiusUsername"),
    authAuthority: optionalText(form, "authAuthority"),
  };

  const parsed = EditBody.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return json({ error: `${issue.path.join(".")}: ${issue.message}` }, { status: 400 });
  }

  const input = parsed.data;

  // The PPPoE username has rules of its own, and the operator is told
  // which one they broke instead of being handed a generic failure.
  let radiusUsername: string | undefined;
  if (input.radiusUsername !== undefined && input.radiusUsername !== "") {
    const checked = validateAccessUsername(input.radiusUsername);
    if (!checked.ok) {
      return json({ error: checked.error }, { status: 400 });
    }
    radiusUsername = checked.username;
  }

  const result = await withTenant(tenantId, async (tx) => {
    const subscription = await tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId },
      select: {
        id: true,
        customerId: true,
        radiusUsername: true,
        siteId: true,
        connectionType: true,
      },
    });

    if (!subscription) return { error: "That subscriber was not found." };

    // A username has to be unique per tenant, and it is the thing the
    // customer dials with, so a collision is refused loudly.
    if (radiusUsername && radiusUsername !== subscription.radiusUsername) {
      const clash = await tx.subscription.findFirst({
        where: {
          tenantId,
          radiusUsername,
          NOT: { id: subscription.id },
        },
        select: { id: true },
      });
      if (clash) {
        return { error: "That PPPoE username is already in use." };
      }
    }

    const customerData: Record<string, unknown> = {};
    if (input.firstName !== undefined) customerData.firstName = input.firstName || null;
    if (input.lastName !== undefined) customerData.lastName = input.lastName || null;
    if (input.fullName !== undefined) customerData.fullName = input.fullName;
    if (input.phone !== undefined) customerData.phone = input.phone || null;
    if (input.email !== undefined) customerData.email = input.email || null;
    if (input.location !== undefined) customerData.location = input.location || null;
    if (input.kraPin !== undefined) customerData.kraPin = input.kraPin || null;
    if (input.latitude !== undefined) customerData.latitude = input.latitude;
    if (input.longitude !== undefined) customerData.longitude = input.longitude;

    const customer = await tx.customer.update({
      where: { id: subscription.customerId },
      data: customerData,
      select: { id: true, fullName: true, accountNumber: true },
    });

    const subscriptionData: Record<string, unknown> = {};
    if (input.siteId !== undefined) {
      subscriptionData.siteId = input.siteId
        ? input.siteId
        : null;
    }
    if (input.connectionType !== undefined) {
      subscriptionData.connectionType = input.connectionType || null;
    }
    if (radiusUsername) {
      subscriptionData.radiusUsername = radiusUsername;
    }
    if (input.authAuthority !== undefined) {
      subscriptionData.authAuthority = input.authAuthority;
    }

    if (Object.keys(subscriptionData).length > 0) {
      await tx.subscription.update({
        where: { id: subscription.id },
        data: subscriptionData,
      });
      // A change to site, access method, username or authentication
      // authority changes the network target. Queue the same idempotent
      // provisioning handler used by normal subscription creation.
      await tx.jobQueue.create({
        data: {
          id: crypto.randomUUID(),
          kind: "provision_subscription",
          payload: { subscriptionId: subscription.id },
          idempotencyKey: `provision:subscriber-edit:${subscription.id}:${crypto.randomUUID()}`,
          tenantId,
        },
      });
    }

    await emitEventInTx(tx, tenantId, "subscriber.updated", {
      subscriptionId: subscription.id,
      customerId: subscription.customerId,
      fullName: customer.fullName,
    });

    return { customer, subscription };
  });

  if ("error" in result && result.error) {
    return json({ error: result.error }, { status: 400 });
  }

  await audit(
    actor.audit,
    "subscriber.updated",
    "subscription",
    subscriptionId,
    { after: { fields: Object.keys(input) } },
  );

  return json({
    ok: true,
    action: "edit",
    detail: "The account was updated.",
    customer: result.customer,
  });
}

/**
 * A field that was not sent at all.
 *
 * Returns undefined so the caller can tell "absent" from "sent empty".
 */
function optionalText(form: FormData, name: string): string | undefined {
  const value = form.get(name);
  if (value === null) return undefined;
  return String(value).trim();
}

/**
 * A number that was not sent at all.
 */
function optionalNumber(form: FormData, name: string): number | undefined {
  const value = form.get(name);
  if (value === null) return undefined;
  const text = String(value).trim();
  if (text === "") return undefined;
  const parsed = Number.parseFloat(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}
