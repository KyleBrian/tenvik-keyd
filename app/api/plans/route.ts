import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission, apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { fairUseAllowanceBytes } from "@/lib/plans/limits";
import { audit, auditContext } from "@/lib/audit";
import { groupNameFor, uniqueSlug } from "@/lib/plans/naming";
import { DEFAULT_PLAN_DEFAULTS } from "@/lib/settings";

export async function GET() {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const plans = await withTenant(session.tenantId, (tx) =>
    tx.plan.findMany({
      where: { tenantId: session.tenantId },
      orderBy: { priceMinor: "asc" },
      include: { _count: { select: { subscriptions: true } } },
    }),
  );

  return json(plans);
}

/**
 * Write down what the operator sells.
 *
 * A plan is the operator's own product: the name their customer sees, the
 * price they charge, the speed they sell, and the profile the router
 * enforces. The platform does not invent them — it used to, and a
 * self-service signup produced a shelf of somebody else's prices that the
 * operator had to delete before they could put their own up.
 *
 * THE RADIUS GROUP IS THE BINDING CONTRACT
 *
 * The group name is what the plan becomes on the network: the profile on
 * the MikroTik, the group in FreeRADIUS. It is derived from the name
 * when the operator does not choose one, because a group has to exist and
 * a name is the only sensible thing to derive it from.
 */
export async function POST(req: Request) {
  const auth = await apiPermission("managePlans");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const form = await req.formData();

  const text = (name: string): string => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  };

  const name = text("name");
  const recurringEnabled = form.get("recurringEnabled") === "on";
  const prepaidEnabled = form.get("prepaidEnabled") === "on";
  const supportsPppoe = form.get("supportsPppoe") === "on";
  const supportsHotspot = form.get("supportsHotspot") === "on";
  if (!recurringEnabled && !prepaidEnabled) {
    return json({ error: "Choose at least one way to sell this package." }, { status: 400 });
  }
  if (!supportsPppoe && !supportsHotspot) {
    return json({ error: "Choose at least one access method." }, { status: 400 });
  }
  if (name.length === 0) {
    return json({ error: "Give the package a name." }, { status: 400 });
  }

  const price = Number(text("price"));
  if (!Number.isFinite(price) || price < 0) {
    return json({ error: "The price has to be a number of shillings." }, { status: 400 });
  }
  const rawPrepaidPrice = text("prepaidPrice");
  const prepaidPrice = recurringEnabled && prepaidEnabled
    ? (rawPrepaidPrice ? Number(rawPrepaidPrice) : price)
    : price;
  if (recurringEnabled && prepaidEnabled && (!Number.isFinite(prepaidPrice) || prepaidPrice < 0)) {
    return json({ error: "The prepaid price has to be a non-negative amount of shillings." }, { status: 400 });
  }
  const prepaidPriceMinor = recurringEnabled && prepaidEnabled && rawPrepaidPrice
    ? BigInt(Math.round(prepaidPrice * 100))
    : null;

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

  const rawValidityDays = text("validityDays");
  const validityDays = rawValidityDays
    ? Number(rawValidityDays)
    : DEFAULT_PLAN_DEFAULTS.defaultValidityDays;
  if (!Number.isInteger(validityDays) || validityDays < 1 || validityDays > 3650) {
    return json(
      { error: "Hotspot access validity must be a whole number of days from 1 to 3650." },
      { status: 400 },
    );
  }

  const fairUseAccess = text("fairUseAccess") || "both";
  const fairUseAction = text("fairUseAction") || "throttle";
  const fairUseThrottleRaw = text("fairUseThrottleKbps");
  const fairUseThrottleKbps = fairUseThrottleRaw ? Number(fairUseThrottleRaw) : null;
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

  // These are separate controls: one-session timeout, cumulative online
  // time across sessions, device concurrency, and a hard HotSpot data cap.
  const sessionTimeoutMinutes = text("sessionTimeoutMinutes")
    ? Number(text("sessionTimeoutMinutes"))
    : 60;
  const onlineTimeLimitHours = text("onlineTimeLimitHours")
    ? Number(text("onlineTimeLimitHours"))
    : 0;
  const maxDevices = text("maxDevices") ? Number(text("maxDevices")) : 1;
  const hotspotDataLimitGb = text("hotspotDataLimitGb")
    ? Number(text("hotspotDataLimitGb"))
    : 0;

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

  const sessionTimeoutSeconds = sessionTimeoutMinutes * 60;
  const onlineTimeLimitSeconds = onlineTimeLimitHours * 3600;
  const isHotspot = form.get("isHotspot") === "on";
  if (isHotspot && (!supportsHotspot || !prepaidEnabled)) {
    return json({ error: "Only prepaid packages that support HotSpot can be published on the HotSpot portal." }, { status: 400 });
  }
  if (!supportsHotspot && (onlineTimeLimitHours > 0 || hotspotDataLimitGb > 0)) {
    return json(
      { error: "Cumulative online-time and hard data quotas are HotSpot-only policies. Mark this package as a HotSpot package or remove those limits." },
      { status: 400 },
    );
  }
  const hotspotDataLimitBytes =
    hotspotDataLimitGb > 0
      ? (BigInt(Math.round(hotspotDataLimitGb * 100)) * 1024n * 1024n * 1024n) / 100n
      : 0n;

  const slug = await uniqueSlug(session.tenantId, name);
  // The tenant-unique slug gives the generated RADIUS group a collision-free
  // initial name. It is persisted and never regenerated on package rename.
  const group = groupNameFor(slug);

  const plan = await withTenant(session.tenantId, (tx) =>
    tx.plan.create({
      data: {
        tenantId: session.tenantId,
        name,
        slug,
        description: text("description") || name,
        // Shillings to minor units. The money is never a float.
        priceMinor: BigInt(Math.round(price * 100)),
        prepaidPriceMinor,
        downloadKbps: Math.round(downloadKbps),
        uploadKbps: Number.isFinite(uploadKbps) ? Math.round(uploadKbps) : 0,
        dataCapBytes,
        recurringEnabled,
        prepaidEnabled,
        supportsPppoe,
        supportsHotspot,
        fairUseEnabled: DEFAULT_PLAN_DEFAULTS.fupEnabled,
        fairUseAccess,
        fairUseAction,
        fairUseThrottleKbps,
        radiusGroup: group,
        radiusVendor: "mikrotik",
        sessionTimeoutSeconds,
        onlineTimeLimitSeconds,
        maxDevices,
        hotspotDataLimitBytes,
        validityDays,
        isHotspot,
      },
    }),
  );

  await audit(
    auditContext(session, req),
    "plan.created",
    "plan",
    plan.id,
    {
      after: {
        name: plan.name,
        slug: plan.slug,
        priceMinor: plan.priceMinor.toString(),
        prepaidPriceMinor: plan.prepaidPriceMinor?.toString() ?? null,
        downloadKbps: plan.downloadKbps,
        uploadKbps: plan.uploadKbps,
        radiusGroup: plan.radiusGroup,
        isHotspot: plan.isHotspot,
        validityDays: plan.validityDays,
        sessionTimeoutSeconds: plan.sessionTimeoutSeconds,
        onlineTimeLimitSeconds: plan.onlineTimeLimitSeconds,
        maxDevices: plan.maxDevices,
        hotspotDataLimitBytes: plan.hotspotDataLimitBytes.toString(),
        fairUseEnabled: plan.fairUseEnabled,
        fairUseAccess: plan.fairUseAccess,
        fairUseAction: plan.fairUseAction,
        fairUseThrottleKbps: plan.fairUseThrottleKbps,
      },
    },
  );

  return json(
    {
      id: plan.id,
      name: plan.name,
      slug: plan.slug,
      priceMinor: plan.priceMinor.toString(),
      radiusGroup: plan.radiusGroup,
    },
    { status: 201 },
  );
}

/**
 * Mark a plan as sellable on the hotspot portal.
 *
 * The portal's shelf is a choice, not a rule: an operator might sell a
 * daily packet on the portal and keep the monthly plans for the office.
 * So the flag belongs to the plan and the operator sets it.
 */
export async function PUT(req: Request) {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const permitted = await apiPermission("managePlans");
  if (!permitted.ok) {
    return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  }

  const body = (await req.json().catch(() => ({}))) as {
    planId?: unknown;
    isHotspot?: unknown;
  };

  const planId = typeof body.planId === "string" ? body.planId : "";
  if (!planId) {
    return json({ error: "which package?" }, { status: 400 });
  }
  if (typeof body.isHotspot !== "boolean") {
    return json({ error: "the shelf state is missing" }, { status: 400 });
  }
  const isHotspot: boolean = body.isHotspot;

  const plan = await withTenant(session.tenantId, (tx) =>
    tx.plan.findFirst({
      where: { id: planId, tenantId: session.tenantId },
      select: { id: true, supportsHotspot: true, prepaidEnabled: true },
    }),
  );
  if (!plan) {
    return json({ error: "that package does not exist" }, { status: 404 });
  }
  if (isHotspot && (!plan.supportsHotspot || !plan.prepaidEnabled)) {
    return json({ error: "Only prepaid packages that support HotSpot can be published on the customer portal." }, { status: 400 });
  }

  const updated = await withTenant(session.tenantId, (tx) =>
    tx.plan.update({
      where: { id: plan.id },
      data: { isHotspot },
      select: { id: true, name: true, isHotspot: true },
    }),
  );

  return json(updated);
}
