import { json } from "@/lib/http";
import { withTenant } from "@/lib/db";
import {
  resolveHotspotTenant,
  resolveHotspotRouterSelection,
} from "@/lib/hotspot/portal";
import { syncSubscriptionToRadius } from "@/lib/radius/sync";
import { resolveRadiusTarget } from "@/lib/radius/database";
import { hotspotProvisioningUsername } from "@/lib/radius/username";
import { readCredential } from "@/lib/credentials";
import { canDeliverHotspotAccess, hotspotAccessPeriod } from "@/lib/hotspot/validity";
import { setHotspotGrant } from "@/lib/hotspot/session";
import { routerOsChapResponse } from "@/lib/hotspot/router-binding";
import { selectVoucherRouterId } from "@/lib/hotspot/voucher-router";

export const dynamic = "force-dynamic";

/**
 * Has the payment landed yet?
 *
 * The portal polls this every couple of seconds after it has sent the
 * customer to their phone to approve the payment.
 *
 * WHY THE ACTIVATION HAPPENS HERE
 *
 * The platform also has a background job that releases a service when a
 * payment settles. That job is the record — it posts the ledger entry and
 * re-projects the RADIUS attributes. But a customer standing in a hotel
 * lobby waiting for the internet should not be waiting for a worker tick,
 * so the switch-on happens here, inline, the moment the money is seen to
 * have arrived. The background job then finds the service already active
 * and confirms it.
 *
 * The two are not in conflict: both act on the same settled payment, and
 * both are idempotent.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  const { tenant: slug } = await params;
  const tenant = await resolveHotspotTenant(slug);
  if (!tenant) {
    return json({ error: "this portal is not set up" }, { status: 404 });
  }

  const url = new URL(req.url);
  const chapId = url.searchParams.get("chap-id");
  const chapChallenge = url.searchParams.get("chap-challenge");
  const subscriptionId = url.searchParams.get("subscription") ?? "";
  if (subscriptionId) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(subscriptionId)) {
      return json({ error: "that voucher service could not be found" }, { status: 404 });
    }
    return pollHotspotSubscription(
      tenant.id,
      subscriptionId,
      url.searchParams.get("routerId"),
      url.searchParams.get("retry") === "1",
      chapId,
      chapChallenge,
    );
  }

  const intentId = url.searchParams.get("intent") ?? "";
  if (!intentId) {
    return json({ error: "which payment?" }, { status: 400 });
  }

  const context = await withTenant(tenant.id, async (tx) => {
    const intent = await tx.paymentIntent.findFirst({
      where: { id: intentId, tenantId: tenant.id },
      select: {
        id: true,
        status: true,
        amountMinor: true,
        subscriptionId: true,
        mpesaReceiptNumber: true,
        metadata: true,
        subscription: {
          select: {
            id: true,
            customerId: true,
            status: true,
            radiusUsername: true,
            radiusPassword: true,
            currentPeriodEnd: true,
            plan: {
              select: {
                name: true,
                downloadKbps: true,
                uploadKbps: true,
                validityDays: true,
              },
            },
          },
        },
      },
    });
    return intent;
  });

  if (!context) {
    return json({ error: "that payment could not be found" }, { status: 404 });
  }

  if (context.status !== "success") {
    return json({
      ok: false,
      status: context.status,
      message:
        context.status === "failed"
          ? "the payment did not go through"
          : context.status === "unknown"
            ? "M-Pesa has not confirmed the request yet. Check your phone and do not start another payment."
            : "waiting for the payment to land",
    });
  }

  const subscription = context.subscription;
  if (!subscription) {
    return json({ error: "that payment has no service behind it" }, { status: 404 });
  }

  // The password was written when the subscription was created. It is read
  // back here so the customer can be given it, and that is the only place
  // it is readable.
  const password = subscription.radiusPassword
    ? readCredential(tenant.id, "radius_password", subscription.radiusPassword)
    : null;

  if (!password) {
    return json({ error: "the account could not be read back" }, { status: 500 });
  }

  // The switch-on. The service was created as "pending" and becomes
  // "active" the moment the money is seen.
  const activationPeriod = hotspotAccessPeriod(
    new Date(),
    subscription.plan.validityDays,
  );
  const current = await withTenant(tenant.id, async (tx) => {
    // The callback worker and this polling request can arrive together.
    // Only the first transition from pending starts the paid access window.
    await tx.subscription.updateMany({
      where: {
        id: subscription.id,
        tenantId: tenant.id,
        status: "pending",
      },
      data: {
        status: "active",
        currentPeriodStart: activationPeriod.start,
        currentPeriodEnd: activationPeriod.end,
      },
    });

    return tx.subscription.findFirst({
      where: { id: subscription.id, tenantId: tenant.id },
      select: {
        status: true,
        suspendReason: true,
        currentPeriodEnd: true,
      },
    });
  });

  if (
    !current ||
    !canDeliverHotspotAccess(current.status, current.suspendReason)
  ) {
    // A successful payment does not override an operator pause or a
    // suspension that the billing worker has not yet safely released.
    const paused = Boolean(current?.suspendReason) || current?.status === "suspended";
    return json({
      ok: false,
      status: paused ? "suspended" : "provisioning",
      message: paused
        ? "Payment received, but this service is paused. Please contact your provider."
        : "Payment received. Your service is being checked before access is restored.",
    }, { status: 202 });
  }

  const metadata = context.metadata && typeof context.metadata === "object"
    ? (context.metadata as Record<string, unknown>)
    : {};
  const routerId = typeof metadata.routerId === "string" ? metadata.routerId : undefined;
  const synced = await syncSubscriptionToRadius(tenant.id, subscription.id, routerId);
  if (!synced.ok) {
    return json({
      ok: false,
      status: "provisioning",
      message: "Payment received. Network access is still being provisioned.",
    }, { status: 202 });
  }

  const username = synced.username ?? subscription.radiusUsername;
  await setHotspotGrant({
    tenantId: tenant.id,
    customerId: subscription.customerId,
    subscriptionId: subscription.id,
    username,
    expiresAt: current.currentPeriodEnd.getTime(),
  });

  return json({
    ok: true,
    status: "success",
    username,
    password,
    chapResponse: routerOsChapResponse(chapId, password, chapChallenge),
    planName: subscription.plan.name,
    expiresAt: current.currentPeriodEnd.toISOString(),
    subscriptionId: subscription.id,
    customerId: subscription.customerId,
    receipt: context.mpesaReceiptNumber,
    router: { ok: true },
  });
}


/**
 * Retry a voucher's network provisioning without redeeming the voucher again.
 * The voucher sale and subscription already exist; this only confirms that
 * the active subscription has reached the selected router or RADIUS target.
 */
async function pollHotspotSubscription(
  tenantId: string,
  subscriptionId: string,
  requestedRouterId: string | null,
  retry: boolean,
  chapId: string | null,
  chapChallenge: string | null,
) {
  const subscription = await withTenant(tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId, accessType: "hotspot" },
      select: {
        id: true,
        customerId: true,
        nasDeviceId: true,
        status: true,
        suspendReason: true,
        radiusUsername: true,
        radiusPassword: true,
        currentPeriodEnd: true,
        plan: { select: { name: true, onlineTimeLimitSeconds: true } },
      },
    }),
  );

  if (!subscription) {
    return json({ error: "that voucher service could not be found" }, { status: 404 });
  }

  const requestedScope = selectVoucherRouterId(requestedRouterId, subscription.nasDeviceId);
  if (!requestedScope.ok) {
    return json({
      ok: false,
      status: "wrong_router",
      message: "This voucher is assigned to a different access point. Connect to the Wi-Fi network for the assigned router, then check again.",
    }, { status: 409 });
  }
  const routerSelection = await resolveHotspotRouterSelection(
    tenantId,
    requestedScope.routerId ?? undefined,
  );
  if (routerSelection.error) {
    return json({
      ok: false,
      status: "provisioning",
      message: "Your voucher is saved. Your provider needs to check the access point before it can connect.",
    }, { status: 202 });
  }
  const selectedRouterId = routerSelection.routerId;

  if (subscription.currentPeriodEnd.getTime() <= Date.now()) {
    return json({
      ok: false,
      status: "expired",
      message: "That voucher's access period has expired.",
    }, { status: 410 });
  }

  if (!canDeliverHotspotAccess(subscription.status, subscription.suspendReason)) {
    return json({
      ok: false,
      status: "suspended",
      message: "Your voucher is saved, but this service is paused. Please contact your provider.",
    }, { status: 202 });
  }

  const password = readCredential(
    tenantId,
    "radius_password",
    subscription.radiusPassword,
  );
  if (!password) {
    return json({ error: "the account could not be read back" }, { status: 500 });
  }

  let provisioning = await withTenant(tenantId, (tx) =>
    tx.radiusProvision.findUnique({
      where: { subscriptionId: subscription.id },
      select: { state: true, nasDeviceId: true },
    }),
  );

  const targetMatches =
    provisioning?.nasDeviceId === selectedRouterId;
  if (provisioning?.state !== "applied" || !targetMatches) {
    if (!retry) {
      return json({
        ok: false,
        status: "provisioning",
        message: "Your voucher is saved. We are waiting for the network to confirm access.",
      }, { status: 202 });
    }

    const synced = await syncSubscriptionToRadius(
      tenantId,
      subscription.id,
      selectedRouterId,
    );
    if (!synced.ok) {
      return json({
        ok: false,
        status: "provisioning",
        message: "Your voucher is accepted. The router is still applying access.",
      }, { status: 202 });
    }

    provisioning = await withTenant(tenantId, (tx) =>
      tx.radiusProvision.findUnique({
        where: { subscriptionId: subscription.id },
        select: { state: true, nasDeviceId: true },
      }),
    );
    if (
      provisioning?.state !== "applied" ||
      provisioning.nasDeviceId !== selectedRouterId
    ) {
      return json({
        ok: false,
        status: "provisioning",
        message: "The network has not confirmed this access yet.",
      }, { status: 202 });
    }
  }

  // Match syncSubscriptionToRadius's target precedence: subscriptions
  // already pinned to a NAS (including portal-created vouchers) prefer
  // RouterOS-local accounts; an unpinned subscription uses configured
  // FreeRADIUS first, with tenant prefixing when that database is shared.
  const radiusTarget = await resolveRadiusTarget(tenantId);
  const usesRouterLocal =
    Boolean(subscription.nasDeviceId) ||
    subscription.plan.onlineTimeLimitSeconds > 0 ||
    !radiusTarget.url;
  const username = hotspotProvisioningUsername(
    tenantId,
    subscription.radiusUsername,
    usesRouterLocal
      ? { kind: "router" }
      : { kind: "freeradius", shared: radiusTarget.shared },
  );
  await setHotspotGrant({
    tenantId,
    customerId: subscription.customerId,
    subscriptionId: subscription.id,
    username,
    expiresAt: subscription.currentPeriodEnd.getTime(),
  });

  return json({
    ok: true,
    status: "success",
    username,
    password,
    chapResponse: routerOsChapResponse(chapId, password, chapChallenge),
    planName: subscription.plan.name,
    expiresAt: subscription.currentPeriodEnd.toISOString(),
    subscriptionId: subscription.id,
    customerId: subscription.customerId,
    router: { ok: true },
  });
}
