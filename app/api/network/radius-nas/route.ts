/**
 * The routers registered with FreeRADIUS.
 *
 * FreeRADIUS will not answer a router it does not know about, and it
 * learns which routers to answer from the `nas` table. This route shows
 * what is registered and lets the operator register a router.
 *
 * The shared secret is never returned. The operator never sees it and
 * never copies it — the platform writes it to both the router and
 * FreeRADIUS.
 */

import { json } from "@/lib/http";
import { apiPermission, apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  deleteNasDevice,
  listNasDevices,
  syncNasDevice,
} from "@/lib/radius/nas";
import { resolveRadiusTarget } from "@/lib/radius/sync";
import { isLegacyPlaintext } from "@/lib/credentials";
import { audit, auditContext } from "@/lib/audit";

export const dynamic = "force-dynamic";

/**
 * What is registered with FreeRADIUS, and what is not.
 *
 * The two lists are the point. A router in the platform but not in
 * FreeRADIUS is a router whose subscribers will all be rejected, and
 * nothing else on the screen says so.
 */
export async function GET(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const target = await resolveRadiusTarget(session.tenantId);

  const devices = await withTenant(session.tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: { tenantId: session.tenantId },
      select: {
        id: true,
        name: true,
        nasName: true,
        shortName: true,
        vendor: true,
        radiusSecret: true,
        isActive: true,
      },
      orderBy: { name: "asc" },
    }),
  );

  const registered = target.url
    ? await listNasDevices({
        tenantId: session.tenantId,
        radiusUrl: target.url,
        shared: target.shared,
      })
    : [];

  const registeredNames = new Set(
    registered.map((entry) => entry.nasName),
  );

  return json({
    // Whether FreeRADIUS is configured at all. When it is not, the
    // platform keeps the subscriber records but cannot push a service out,
    // and the operator needs to know that before they wonder why nobody
    // can log in.
    radiusConfigured: Boolean(target.url),
    sharedDatabase: target.shared,
    registered,
    devices: devices.map((device) => ({
      id: device.id,
      name: device.name,
      nasName: device.nasName,
      shortName: device.shortName,
      vendor: device.vendor,
      isActive: device.isActive,
      // Whether a secret is configured, and whether it is still in the
      // clear. The secret ITSELF is never returned — it is write-only.
      hasSecret: Boolean(device.radiusSecret),
      secretIsPlaintext: isLegacyPlaintext(device.radiusSecret),
      registered: registeredNames.has(device.nasName),
    })),
  });
}

/**
 * Register a router with FreeRADIUS.
 *
 * The secret is created only if the router does not have one. Calling
 * this again for a router that is already registered does NOT rotate the
 * secret — rotating it would lock out every subscriber on that router if
 * the process died between updating the router and updating FreeRADIUS.
 */
export async function POST(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const permitted = await apiPermission("manageNetwork");
  if (!permitted.ok) {
    return json({ error: permitted.error }, { status: permitted.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  let body: { nasDeviceId?: string };
  try {
    body = await request.json();
  } catch {
    return json(
      { error: "invalid_body", message: "The body must be JSON" },
      { status: 400 },
    );
  }

  if (!body.nasDeviceId) {
    return json(
      {
        error: "invalid_request",
        message: "A nasDeviceId is required",
      },
      { status: 400 },
    );
  }

  const device = await withTenant(session.tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { id: body.nasDeviceId, tenantId: session.tenantId },
      select: {
        id: true,
        name: true,
        nasName: true,
        shortName: true,
        vendor: true,
        radiusSecret: true,
      },
    }),
  );

  if (!device) {
    return json(
      { error: "not_found", message: "That router does not exist" },
      { status: 404 },
    );
  }

  const target = await resolveRadiusTarget(session.tenantId);

  if (!target.url) {
    return json(
      {
        error: "radius_not_configured",
        message:
          "No FreeRADIUS database is configured for this deployment, so " +
          "the router cannot be registered with one",
      },
      { status: 409 },
    );
  }

  const result = await syncNasDevice({
    tenantId: session.tenantId,
    nasName: device.nasName,
    shortName: device.shortName ?? device.name,
    vendor: device.vendor,
    storedSecret: device.radiusSecret,
    radiusUrl: target.url,
    shared: target.shared,
  });

  if (!result.ok) {
    return json(
      {
        error: "radius_write_failed",
        message: result.reason ?? "The NAS row could not be written",
      },
      { status: 502 },
    );
  }

  await audit(
    auditContext(session, request),
    "radius.nas_registered",
    "nas_device",
    device.id,
    { after: { nasName: result.nasName, created: result.created } },
  );

  return json({
    ok: true,
    nasName: result.nasName,
    created: result.created,
  });
}

/**
 * Remove a router from FreeRADIUS.
 *
 * Only for a router that is being removed from the platform on purpose.
 * A router that has merely gone unreachable keeps its registration —
 * fixing the outage should not require re-registering the router.
 */
export async function DELETE(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const permitted = await apiPermission("manageNetwork");
  if (!permitted.ok) {
    return json({ error: permitted.error }, { status: permitted.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const url = new URL(request.url);
  const nasDeviceId = url.searchParams.get("nasDeviceId");

  if (!nasDeviceId) {
    return json(
      {
        error: "invalid_request",
        message: "A nasDeviceId is required",
      },
      { status: 400 },
    );
  }

  const device = await withTenant(session.tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { id: nasDeviceId, tenantId: session.tenantId },
      select: { id: true, name: true, nasName: true },
    }),
  );

  if (!device) {
    return json(
      { error: "not_found", message: "That router does not exist" },
      { status: 404 },
    );
  }

  const target = await resolveRadiusTarget(session.tenantId);

  if (!target.url) {
    return json(
      {
        error: "radius_not_configured",
        message: "No FreeRADIUS database is configured",
      },
      { status: 409 },
    );
  }

  const result = await deleteNasDevice({
    tenantId: session.tenantId,
    nasName: device.nasName,
    radiusUrl: target.url,
    shared: target.shared,
  });

  return json({
    ok: result.ok,
    message: result.reason ?? `Removed ${device.nasName} from FreeRADIUS`,
  });
}
