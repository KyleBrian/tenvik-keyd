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
import { groupNameFor } from "@/lib/plans/naming";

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
  if (!Number.isFinite(downloadKbps) || downloadKbps <= 0) {
    return json(
      { error: "The download speed has to be a number of kilobits per second." },
      { status: 400 },
    );
  }

  const uploadKbps = Number(text("uploadKbps"));
  const dataCapGb = Number(text("dataCapGb"));
  const dataCapBytes =
    Number.isFinite(dataCapGb) && dataCapGb > 0
      ? BigInt(Math.round(dataCapGb)) * 1024n * 1024n * 1024n
      : 0n;

  const name = text("name");
  const nextName = name || plan.name;
  const description = text("description");
  const radiusGroup = text("radiusGroup");
  const validityDays = Number(text("validityDays"));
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
  if (!Number.isInteger(validityDays) || validityDays < 1 || validityDays > 3650) {
    return json(
      { error: "Hotspot access validity must be a whole number of days from 1 to 3650." },
      { status: 400 },
    );
  }

  const updated = await withTenant(session.tenantId, (tx) =>
    tx.plan.update({
      where: { id: plan.id },
      data: {
        ...(name.length > 0 ? { name } : {}),
        ...(form.has("description") ? { description: description || null } : {}),
        ...(form.has("radiusGroup")
          ? { radiusGroup: radiusGroup || groupNameFor(nextName) }
          : {}),
        priceMinor: BigInt(Math.round(price * 100)),
        downloadKbps: Math.round(downloadKbps),
        uploadKbps: Number.isFinite(uploadKbps) ? Math.round(uploadKbps) : 0,
        dataCapBytes,
        fairUseEnabled: form.get("fairUseEnabled") === "on",
        fairUseAccess,
        fairUseAction,
        fairUseThrottleKbps,
        validityDays,
        isHotspot: form.get("isHotspot") === "on",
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
        downloadKbps: updated.downloadKbps,
        uploadKbps: updated.uploadKbps,
        radiusGroup: updated.radiusGroup,
        isHotspot: updated.isHotspot,
        validityDays: updated.validityDays,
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
    radiusGroup: string;
    downloadKbps: number;
    uploadKbps: number;
    sessionTimeoutSeconds: number;
  },
): Promise<{ notes: string[]; failures: string[] }> {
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
    slug: plan.name,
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
          1,
          Math.round(plan.sessionTimeoutSeconds / 60),
        ),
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
