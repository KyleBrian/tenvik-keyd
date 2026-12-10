import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { auditContext } from "@/lib/audit";
import { adoptDevice } from "@/lib/network/discovery/adopt";

export const dynamic = "force-dynamic";

/**
 * Adopt a discovered device.
 *
 * One press. The technician picks the device, types the password if the
 * platform does not have it, and confirms.
 *
 * WHAT HAPPENS HERE
 *
 *   1. The platform logs in over the RouterOS API and reads the router's
 *      own account of itself — model, version, serial number, identity,
 *      its own MAC address.
 *   2. It checks whether the router is already managed, matching on the
 *      MAC address first. If it is, the existing record is UPDATED. There
 *      is never a second record of one router.
 *   3. It saves the router, with the credentials encrypted, attached to
 *      the site the device was discovered from.
 *   4. It writes back what it learned about the hardware.
 *
 * AND WHAT DOES NOT HAPPEN, UNLESS IT IS ASKED FOR
 *
 * The router's RADIUS configuration is NOT changed. Writing it changes
 * how every subscriber on that router authenticates, and that is not
 * something to do behind somebody's back.
 *
 * `applyRadius: true` asks for it by name. Without that, the router is
 * registered, monitored and synchronised, and the response says exactly
 * that the RADIUS settings were left alone.
 *
 * THE PASSWORD IS NEVER ECHOED
 *
 * It is used for one connection and dropped. The response says whether a
 * password was stored, not what it was.
 */
export async function POST(request: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: auth.session.tenantId,
  });
  if (limited) return limited;

  const tenantId = auth.session.tenantId;

  const contentType = request.headers.get("content-type") ?? "";
  let deviceId = "";
  let siteId: string | null = null;
  let name: string | null = null;
  let username: string | null = null;
  let password: string | null = null;
  let radiusServerIp: string | null = null;
  let applyRadius = false;

  if (contentType.includes("application/json")) {
    const body = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    deviceId = String(body.deviceId ?? body.id ?? "").trim();
    siteId = body.siteId ? String(body.siteId).trim() : null;
    name = body.name ? String(body.name).trim() : null;
    username = body.username ? String(body.username).trim() : null;
    // A blank password is a real password on a freshly reset router,
    // so an empty string that was explicitly sent is kept. Absence (no
    // key, or non-string) becomes null and falls back to the environment.
    password =
      typeof body.password === "string" ? body.password : null;
    radiusServerIp = body.radiusServerIp
      ? String(body.radiusServerIp).trim()
      : null;
    applyRadius = body.applyRadius === true || body.applyRadius === "true";
  } else {
    const form = await request.formData();
    deviceId = String(form.get("deviceId") ?? form.get("id") ?? "").trim();
    siteId = form.get("siteId") ? String(form.get("siteId")).trim() : null;
    name = form.get("name") ? String(form.get("name")).trim() : null;
    username = form.get("username") ? String(form.get("username")).trim() : null;
    password =
      typeof form.get("password") === "string"
        ? (form.get("password") as string)
        : null;
    radiusServerIp = form.get("radiusServerIp")
      ? String(form.get("radiusServerIp")).trim()
      : null;
    applyRadius = form.get("applyRadius") === "true" || form.get("applyRadius") === "on";
  }

  if (!deviceId) {
    return json({ error: "which device?" }, { status: 400 });
  }

  const result = await adoptDevice({
    tenantId,
    deviceId,
    siteId,
    name,
    username,
    password,
    radiusServerIp,
    applyRadius,
    audit: auditContext(auth.session, request),
  });

  if (!result.ok) {
    // The failure is reported as a 422 with the reason. It is not a 500:
    // nothing is broken, the router just could not be adopted, and the
    // reason is the useful part.
    return json(result, { status: 422 });
  }

  return json(result, { status: result.outcome === "created" ? 201 : 200 });
}
