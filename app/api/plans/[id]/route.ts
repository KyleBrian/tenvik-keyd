import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { audit, auditContext } from "@/lib/audit";
import { RouterOsClient } from "@/lib/network/routeros";
import { resolveRouter } from "@/lib/network/router-target";
import {
  profileNameFor,
  writeProfile,
} from "@/lib/network/mikrotik-profiles";
import { fairUseAllowanceBytes, hotspotDataLimitGigabytes } from "@/lib/plans/limits";

export const dynamic = "force-dynamic";

/**
 * One plan.
 *
 * Two actions:
 *
 *   update   change what the package is — the price, the speeds, the cap
 *   network  write the plan onto the routers, as a profile they can point
 *            their subscribers at
 *
 * THE NETWORK ACTION
 *
 * A plan is a profile on the router. The subscribers on it point at that
 * profile, so the price change the operator makes here becomes a rate
 * limit the router enforces — and it is ONE edit, not a rewrite of every
 * account on the box.
 *
 * This is the "make it reflect on the MikroTik" step, and it is separate
 * from the plan being saved because writing to a router is a thing that
 * can fail, and a plan that is saved is a plan that is saved whether or
 * not the router answered.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await apiPermission("managePlans");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const { id } = await params;
  const form = await req.formData();
  const action = String(form.get("action") ?? "").trim();

  const plan = await withTenant(session.tenantId, (tx) =>
    tx.plan.findFirst({
      where: { id, tenantId: session.tenantId },
    }),
  );

  if (!plan) {
    return json({ error: "That package does not exist." }, { status: 404 });
  }

  if (action === "network") {
    const result = await pushToRouters(session.tenantId, plan);
    await audit(
      auditContext(session, req),
      "plan.pushed_to_network",
      "plan",
      plan.id,
      { after: { routers: result.notes.length, failures: result.failures.length } },
    );
    return json({
      ok: result.failures.length === 0,
      detail: result.notes.join(" · "),
      routers: result.notes,
      failures: result.failures,
    });
  }

  if (action !== "update") {
    return json({ error: "That action is not one this platform knows." }, { status: 400 });
  }

  const text = (name: string): string => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  };

  const price = Number(text("price"));
  if (!Number.isFinite(price) || price < 0) {
    return json({ error: "The price has to be a number of shillings." }, { status: 400 });
  }

  const downloadKbps = Number(text("downloadKbps"));
  const uploadKbps = Number(text("uploadKbps"));
  if (!Number.isFinite(downloadKbps) || downloadKbps <= 0) {
    return json(
      { error: "The download speed has to be a number of kilobits per second." },
      { status: 400 },
    );
  }
  if (!Number.isFinite(uploadKbps) || uploadKbps <= 0) {
    return json(
      { error: "The upload speed has to be a positive number of kilobits per second." },
      { status: 400 },
    );
  }

  const dataCapGb = Number(text("dataCapGb"));
  const dataCapBytes = fairUseAllowanceBytes(dataCapGb);
  if (dataCapBytes === null) {
    return json(
      { error: "Fair-use allowance must be zero (unlimited) or a valid non-negative number of GB." },
      { status: 400 },
    );
  }

  const name = text("name");
  const description = text("description");
  const validityDays = form.has("validityDays")
    ? Number(text("validityDays"))
    : plan.validityDays;
  const recurringEnabled = form.has("recurringEnabled")
    ? form.get("recurringEnabled") === "on"
    : plan.recurringEnabled;
  const prepaidEnabled = form.has("prepaidEnabled")
    ? form.get("prepaidEnabled") === "on"
    : plan.prepaidEnabled;
  const rawPrepaidPrice = text("prepaidPrice");
  const prepaidPrice = recurringEnabled && prepaidEnabled
    ? (rawPrepaidPrice ? Number(rawPrepaidPrice) : Number(price))
    : Number(price);
  if (recurringEnabled && prepaidEnabled && (!Number.isFinite(prepaidPrice) || prepaidPrice < 0)) {
    return json({ error: "The prepaid price has to be a non-negative amount of shillings." }, { status: 400 });
  }
  // price_minor remains the recurring/base price used by existing
  // subscriptions. A prepaid-only edit must never reprice those subscribers.
  const nextPrepaidPriceMinor = !prepaidEnabled
    ? plan.prepaidPriceMinor
    : recurringEnabled
      ? (rawPrepaidPrice ? BigInt(Math.round(prepaidPrice * 100)) : null)
      : BigInt(Math.round(Number(price) * 100));
  const supportsPppoe = form.has("supportsPppoe")
    ? form.get("supportsPppoe") === "on"
    : plan.supportsPppoe;
  const supportsHotspot = form.has("supportsHotspot")
    ? form.get("supportsHotspot") === "on"
    : plan.supportsHotspot;
  const sessionTimeoutMinutes = form.has("sessionTimeoutMinutes")
    ? Number(text("sessionTimeoutMinutes"))
    : Math.round(plan.sessionTimeoutSeconds / 60);
  const onlineTimeLimitHours = form.has("onlineTimeLimitHours")
    ? Number(text("onlineTimeLimitHours"))
    : Math.round(plan.onlineTimeLimitSeconds / 3600);
  const maxDevices = form.has("maxDevices")
    ? Number(text("maxDevices"))
    : plan.maxDevices;
  const hotspotDataLimitGb = form.has("hotspotDataLimitGb")
    ? Number(text("hotspotDataLimitGb"))
    : hotspotDataLimitGigabytes(plan.hotspotDataLimitBytes);
  const fairUseAccess = form.has("fairUseAccess")
    ? text("fairUseAccess") || "both"
    : plan.fairUseAccess;
  const fairUseAction = form.has("fairUseAction")
    ? text("fairUseAction") || "throttle"
    : plan.fairUseAction;
  const fairUseThrottleRaw = form.has("fairUseThrottleKbps")
    ? text("fairUseThrottleKbps")
    : "";
  const fairUseThrottleKbps = form.has("fairUseThrottleKbps")
    ? (fairUseThrottleRaw ? Number(fairUseThrottleRaw) : null)
    : plan.fairUseThrottleKbps;
  if (!["both", "hotspot", "pppoe", "none"].includes(fairUseAccess)) {
    return json({ error: "Choose a valid fair-use access scope." }, { status: 400 });
  }
  if (!["throttle", "monitor_only"].includes(fairUseAction)) {
    return json({ error: "Choose a supported fair-use action." }, { status: 400 });
  }
  if (fairUseThrottleKbps !== null &&
      (!Number.isInteger(fairUseThrottleKbps) || fairUseThrottleKbps <= 0)) {
    return json({ error: "A custom fair-use speed must be a positive whole number of kbps." }, { status: 400 });
  }
  if (!Number.isInteger(validityDays) || validityDays < 1 || validityDays > 3650) {
    return json(
      { error: "Hotspot access validity must be a whole number of days from 1 to 3650." },
      { status: 400 },
    );
  }
  if (!Number.isInteger(sessionTimeoutMinutes) || sessionTimeoutMinutes < 0 || sessionTimeoutMinutes > 1440) {
    return json({ error: "Session timeout must be 0 (unlimited) or a whole number of minutes up to 1440." }, { status: 400 });
  }
  if (!Number.isInteger(onlineTimeLimitHours) || onlineTimeLimitHours < 0 || onlineTimeLimitHours > 720) {
    return json({ error: "Total online time must be 0 (unlimited) or a whole number of hours up to 720." }, { status: 400 });
  }
  if (!Number.isInteger(maxDevices) || maxDevices < 1 || maxDevices > 100) {
    return json({ error: "Maximum simultaneous devices must be a whole number from 1 to 100." }, { status: 400 });
  }
  if (!Number.isFinite(hotspotDataLimitGb) || hotspotDataLimitGb < 0 || hotspotDataLimitGb > 100000) {
    return json({ error: "HotSpot data limit must be 0 (unlimited) or a valid number of GB." }, { status: 400 });
  }

  const isHotspot = form.has("isHotspot")
    ? form.get("isHotspot") === "on"
    : plan.isHotspot;
  if (!recurringEnabled && !prepaidEnabled) {
    return json({ error: "Choose at least one way to sell this package." }, { status: 400 });
  }
  if (!supportsPppoe && !supportsHotspot) {
    return json({ error: "Choose at least one access method." }, { status: 400 });
  }
  if (isHotspot && (!supportsHotspot || !prepaidEnabled)) {
    return json({ error: "Only prepaid packages that support HotSpot can be published on the HotSpot portal." }, { status: 400 });
  }
  if (
    !supportsHotspot &&
    ((form.has("onlineTimeLimitHours") && onlineTimeLimitHours > 0) ||
      (form.has("hotspotDataLimitGb") && hotspotDataLimitGb > 0))
  ) {
    return json(
      { error: "Cumulative online-time and hard data quotas require HotSpot access." },
      { status: 400 },
    );
  }

  const updated = await withTenant(session.tenantId, (tx) =>
    tx.plan.update({
      where: { id: plan.id },
      data: {
        ...(name.length > 0 ? { name } : {}),
        ...(form.has("description") ? { description: description || null } : {}),
        priceMinor: recurringEnabled ? BigInt(Math.round(price * 100)) : plan.priceMinor,
        prepaidPriceMinor: nextPrepaidPriceMinor,
        downloadKbps: Math.round(downloadKbps),
        uploadKbps: Number.isFinite(uploadKbps) ? Math.round(uploadKbps) : 0,
        dataCapBytes,
        recurringEnabled,
        prepaidEnabled,
        supportsPppoe,
        supportsHotspot,
        fairUseEnabled: form.has("fairUseEnabled")
          ? form.get("fairUseEnabled") === "on"
          : plan.fairUseEnabled,
        fairUseAccess,
        fairUseAction,
        fairUseThrottleKbps,
        validityDays,
        sessionTimeoutSeconds: sessionTimeoutMinutes * 60,
        onlineTimeLimitSeconds: onlineTimeLimitHours * 3600,
        maxDevices,
        hotspotDataLimitBytes:
          hotspotDataLimitGb > 0
            ? (BigInt(Math.round(hotspotDataLimitGb * 100)) * 1024n * 1024n * 1024n) / 100n
            : 0n,
        isHotspot,
        isActive: form.get("isActive") === "on",
      },
    }),
  );

  await audit(
    auditContext(session, req),
    "plan.updated",
    "plan",
    plan.id,
    {
      after: {
        name: updated.name,
        priceMinor: updated.priceMinor.toString(),
        prepaidPriceMinor: updated.prepaidPriceMinor?.toString() ?? null,
        downloadKbps: updated.downloadKbps,
        uploadKbps: updated.uploadKbps,
        radiusGroup: updated.radiusGroup,
        isHotspot: updated.isHotspot,
        validityDays: updated.validityDays,
        sessionTimeoutSeconds: updated.sessionTimeoutSeconds,
        onlineTimeLimitSeconds: updated.onlineTimeLimitSeconds,
        maxDevices: updated.maxDevices,
        hotspotDataLimitBytes: updated.hotspotDataLimitBytes.toString(),
        fairUseEnabled: updated.fairUseEnabled,
        fairUseAccess: updated.fairUseAccess,
        fairUseAction: updated.fairUseAction,
        fairUseThrottleKbps: updated.fairUseThrottleKbps,
        isActive: updated.isActive,
      },
    },
  );

  return json({ ok: true, id: updated.id, name: updated.name });
}

/**
 * Write the plan's profile onto every router the platform can reach.
 *
 * The notes say what happened on each one, because a router that could
 * not be reached is a thing the operator has to know about — a plan that
 * was saved but never reached the network is a plan whose subscribers
 * are still on the old speed.
 */
async function pushToRouters(
  tenantId: string,
  plan: {
    id: string;
    name: string;
    slug: string;
    radiusGroup: string;
    downloadKbps: number;
    uploadKbps: number;
    sessionTimeoutSeconds: number;
    maxDevices: number;
    supportsHotspot: boolean;
    supportsPppoe: boolean;
  },
): Promise<{ notes: string[]; failures: string[] }> {
  const existingAccessTypes = await withTenant(tenantId, (tx) =>
    tx.subscription.findMany({
      where: {
        tenantId,
        planId: plan.id,
        status: { in: ["active", "grace", "past_due"] },
      },
      select: { accessType: true },
      distinct: ["accessType"],
    }),
  );
  const hasHotspotSubscribers = existingAccessTypes.some((item) => item.accessType === "hotspot");
  const hasPppoeSubscribers = existingAccessTypes.some((item) => item.accessType === "pppoe");

  const routers = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  );

  const notes: string[] = [];
  const failures: string[] = [];

  const profileName = profileNameFor({
    radiusGroup: plan.radiusGroup,
    slug: plan.slug,
  });

  for (const router of routers) {
    const resolved = await resolveRouter(tenantId, router.id);
    if (!resolved.ok) {
      failures.push(`${router.name}: ${resolved.error}`);
      continue;
    }

    const client = new RouterOsClient({
      host: resolved.router.host,
      username: resolved.router.username,
      password: resolved.router.password,
      timeoutMs: 10_000,
    });

    try {
      await client.login();
      const result = await writeProfile(client, {
        name: profileName,
        downloadKbps: plan.downloadKbps,
        uploadKbps: plan.uploadKbps,
        sessionTimeoutMinutes: Math.max(
          0,
          Math.round(plan.sessionTimeoutSeconds / 60),
        ),
        sharedUsers: plan.maxDevices,
        // A sales toggle must not remove the profile used by existing subscribers.
        hotspot: plan.supportsHotspot || hasHotspotSubscribers,
        pppoe: plan.supportsPppoe || hasPppoeSubscribers,
      });

      if (result.ok) {
        notes.push(`${router.name}: ${result.detail}`);
      } else {
        failures.push(`${router.name}: ${result.reason ?? "the profile was not written"}`);
      }
    } catch (error) {
      failures.push(
        `${router.name}: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      client.close();
    }
  }

  if (routers.length === 0) {
    notes.push("There are no routers registered for this operator.");
  }

  return { notes, failures };
}

/**
 * Permanently remove an unused package from this operator's database.
 * Packages with subscriptions, vouchers, or price history remain intact so
 * their financial and service records keep their original meaning.
 */
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await apiPermission("managePlans");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await params;
  const result = await withTenant(auth.session.tenantId, async (tx) => {
    const plan = await tx.plan.findFirst({
      where: { id, tenantId: auth.session.tenantId },
      select: {
        id: true,
        name: true,
        _count: {
          select: {
            subscriptions: true,
            vouchers: true,
            priceListVersions: true,
          },
        },
      },
    });

    if (!plan) return { kind: "missing" as const };

    const usage = {
      subscriptions: plan._count.subscriptions,
      vouchers: plan._count.vouchers,
      priceHistory: plan._count.priceListVersions,
    };
    if (Object.values(usage).some((count) => count > 0)) {
      return { kind: "in-use" as const, usage };
    }

    await tx.plan.delete({ where: { id: plan.id } });
    return { kind: "deleted" as const, id: plan.id, name: plan.name };
  });

  if (result.kind === "missing") {
    return json({ error: "That package does not exist." }, { status: 404 });
  }
  if (result.kind === "in-use") {
    return json(
      {
        error:
          "This package is still linked to service, voucher, or price-history records. Withdraw it instead to preserve those records.",
        usage: result.usage,
      },
      { status: 409 },
    );
  }

  await audit(
    auditContext(auth.session, req),
    "plan.deleted",
    "plan",
    result.id,
    { before: { name: result.name } },
  );

  return json({ ok: true, id: result.id });
}
