import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission, apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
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
  if (name.length === 0) {
    return json({ error: "Give the package a name." }, { status: 400 });
  }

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

  const dataCapGb = Number(text("dataCapGb"));
  const dataCapBytes =
    Number.isFinite(dataCapGb) && dataCapGb > 0
      ? BigInt(Math.round(dataCapGb)) * 1024n * 1024n * 1024n
      : 0n;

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

  // RouterOS session-timeout / PPP idle-timeout is a separate control.
  // It must not be derived from the package's prepaid access duration.
  const sessionTimeoutSeconds = 3600;

  const requestedGroup = text("radiusGroup");
  const group =
    requestedGroup.length > 0
      ? requestedGroup
      : groupNameFor(name);

  const slug = await uniqueSlug(session.tenantId, name);

  const plan = await withTenant(session.tenantId, (tx) =>
    tx.plan.create({
      data: {
        tenantId: session.tenantId,
        name,
        slug,
        description: text("description") || name,
        // Shillings to minor units. The money is never a float.
        priceMinor: BigInt(Math.round(price * 100)),
        downloadKbps: Math.round(downloadKbps),
        uploadKbps: Number.isFinite(uploadKbps) ? Math.round(uploadKbps) : 0,
        dataCapBytes,
        fairUseEnabled: form.get("fairUseEnabled") === "on",
        fairUseAccess,
        fairUseAction,
        fairUseThrottleKbps,
        radiusGroup: group,
        radiusVendor: "mikrotik",
        sessionTimeoutSeconds,
        validityDays,
        isHotspot: form.get("isHotspot") === "on",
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
        downloadKbps: plan.downloadKbps,
        uploadKbps: plan.uploadKbps,
        radiusGroup: plan.radiusGroup,
        isHotspot: plan.isHotspot,
        validityDays: plan.validityDays,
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
      select: { id: true },
    }),
  );
  if (!plan) {
    return json({ error: "that package does not exist" }, { status: 404 });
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
