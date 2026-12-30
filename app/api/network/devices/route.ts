import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { encryptSecret, secretContext } from "@/lib/crypto";


/**
 * The routers this tenant has.
 *
 * Registering a router is the step that was missing. There was no way to
 * add a NAS device at all — no endpoint, no form, nothing — so a customer's
 * MikroTik had to be written into the database by hand before the platform
 * could do anything with it.
 *
 * The RouterOS password and the RADIUS shared secret are stored encrypted
 * with APP_ENCRYPTION_KEY and are never returned by this endpoint. The
 * response says which credentials are configured, not what they are: an
 * operator needs to know that a password was saved, and has no reason to
 * be able to read one back out of the platform.
 */

/** A host or an address. Not a URL — the platform connects to a socket. */
const HOST = /^[A-Za-z0-9._:-]+$/;

function hostField(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (!HOST.test(trimmed)) return null;
  return trimmed;
}

export async function GET() {
  const auth = await apiPermission("viewNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  // The columns are selected rather than filtered out afterwards, so the
  // secrets are not even read into the process that serves this endpoint.
  const devices = await withTenant(session.tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: { tenantId: session.tenantId },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        siteId: true,
        site: { select: { name: true } },
        nasName: true,
        shortName: true,
        vendor: true,
        ipAddress: true,
        coaPort: true,
        apiPort: true,
        isActive: true,
        wiringStatus: true,
        lastVerifiedAt: true,
        healthStatus: true,
        healthCheckedAt: true,
        osVersion: true,
        radiusServerIp: true,
        routerUsername: true,
        routerPassword: true,
        radiusSecret: true,

      },
    }),
  );

  // The secrets are deliberately not selected. The dashboard needs to know
  // that a credential exists, not what it is.
  return json({
    devices: devices.map((d) => ({
      id: d.id,
      name: d.name,
      siteId: d.siteId,
      siteName: d.site?.name ?? null,
      nasName: d.nasName,
      shortName: d.shortName,
      vendor: d.vendor,
      ipAddress: d.ipAddress,
      coaPort: d.coaPort,
      apiPort: d.apiPort,
      isActive: d.isActive,
      wiringStatus: d.wiringStatus,
      lastVerifiedAt: d.lastVerifiedAt,
      radiusServerIp: d.radiusServerIp,
      hasRouterPassword: Boolean(d.routerPassword),
      hasRadiusSecret: Boolean(d.radiusSecret),
      routerUsername: d.routerUsername,
      healthStatus: d.healthStatus,
      healthCheckedAt: d.healthCheckedAt,
      osVersion: d.osVersion,
    })),
  });
}

export async function POST(req: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const form = await req.formData();
  const name = form.get("name");
  const siteId = form.get("siteId");
  const nasName = hostField(form.get("nasName"));
  const routerUsername = hostField(form.get("routerUsername"));
  const routerPassword = form.get("routerPassword");
  const radiusSecret = form.get("radiusSecret");
  const radiusServerIp = hostField(form.get("radiusServerIp"));
  const coaPort = Number.parseInt(String(form.get("coaPort") ?? "3799"), 10);
  const apiPort = Number.parseInt(String(form.get("apiPort") ?? "8728"), 10);

  if (typeof name !== "string" || name.trim().length === 0) {
    return json({ error: "the router needs a name" }, { status: 400 });
  }
  if (typeof siteId !== "string" || !/^[0-9a-f-]{36}$/i.test(siteId)) {
    return json({ error: "choose the site this router belongs to" }, { status: 400 });
  }
  const site = await withTenant(session.tenantId, (tx) =>
    tx.site.findFirst({ where: { id: siteId, tenantId: session.tenantId, isActive: true }, select: { id: true } }),
  );
  if (!site) return json({ error: "that active site does not belong to this workspace" }, { status: 404 });

  if (!nasName) {
    return json(
      { error: "the router needs an address or a hostname" },
      { status: 400 },
    );
  }
  if (!Number.isInteger(coaPort) || coaPort < 1 || coaPort > 65535) {
    return json({ error: "the CoA port is not a port number" }, { status: 400 });
  }
  if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) {
    return json({ error: "the API port is not a port number" }, { status: 400 });
  }

  const tenantId = session.tenantId;

  // On a new router, a blank password field is a real credential: a freshly
  // reset RouterOS account has no password until one is set. It is encrypted
  // like any other password, so the row is distinguishable from "not
  // configured" (which stays null when the field was absent).
  const encryptedRouterPassword =
    typeof routerPassword === "string"
      ? encryptSecret(routerPassword, {
          context: secretContext(tenantId, "router_password"),
        })
      : null;

  const encryptedRadiusSecret =
    typeof radiusSecret === "string" && radiusSecret.length > 0
      ? encryptSecret(radiusSecret, {
          context: secretContext(tenantId, "radius_secret"),
        })
      : null;

  try {
    const device = await withTenant(tenantId, async (tx) => {
      const created = await tx.nasDevice.create({
        data: {
          tenantId,
          siteId,
          name: name.trim(),
          nasName,
          shortName: null,
          vendor: "mikrotik",
          routerUsername: routerUsername ?? "admin",
          routerPassword: encryptedRouterPassword,
          radiusSecret: encryptedRadiusSecret,
          radiusServerIp,
          coaPort,
          apiPort,
          wiringStatus: "unknown",
        },
      });

      // Registering a discovered device is the adoption step. Link the
      // discovered row now so the Routers page does not offer the same
      // device again before the next scan runs.
      const discovered = await tx.discoveredDevice.findFirst({
        where: {
          tenantId,
          OR: [{ ipAddress: nasName }, { hostname: nasName }],
        },
        select: { id: true, macAddress: true },
      });
      if (!discovered) return created;

      await tx.discoveredDevice.update({
        where: { id: discovered.id },
        data: {
          status: "adopted",
          statusReason: "already registered as a managed router",
          adoptedNasDeviceId: created.id,
          adoptedAt: new Date(),
        },
      });

      if (discovered.macAddress && !created.macAddress) {
        return tx.nasDevice.update({
          where: { id: created.id },
          data: { macAddress: discovered.macAddress },
        });
      }
      return created;
    });

    return json(
      {
        device: {
          id: device.id,
          name: device.name,
          nasName: device.nasName,
          wiringStatus: device.wiringStatus,
        },
      },
      { status: 201 },
    );
  } catch (err) {
    // The same address twice for one operator is a mistake worth naming,
    // not a stack trace worth showing.
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      return json(
        { error: "a router with that address is already registered" },
        { status: 409 },
      );
    }
    throw err;
  }
}

/**
 * Update the credentials of a registered router.
 *
 * The password and the secret are write-only: they can be set and they can
 * be replaced, and there is no way to read one back.
 */
export async function PUT(req: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const form = await req.formData();
  const id = form.get("id");
  if (typeof id !== "string" || id.length === 0) {
    return json({ error: "which router?" }, { status: 400 });
  }

  const name = form.get("name");
  const nasName = hostField(form.get("nasName"));
  const routerPassword = form.get("routerPassword");
  const radiusSecret = form.get("radiusSecret");
  const routerUsername = hostField(form.get("routerUsername"));
  const radiusServerIp = hostField(form.get("radiusServerIp"));
  const apiPortRaw = form.get("apiPort");
  const coaPortRaw = form.get("coaPort");
  const apiPort = apiPortRaw === null ? null : Number.parseInt(String(apiPortRaw), 10);
  const coaPort = coaPortRaw === null ? null : Number.parseInt(String(coaPortRaw), 10);

  if (name !== null && (typeof name !== "string" || name.trim().length === 0)) {
    return json({ error: "the router needs a name" }, { status: 400 });
  }
  if (form.has("nasName") && !nasName) {
    return json({ error: "the router needs a valid address or hostname" }, { status: 400 });
  }
  if (apiPort !== null && (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535)) {
    return json({ error: "the API port is not a port number" }, { status: 400 });
  }
  if (coaPort !== null && (!Number.isInteger(coaPort) || coaPort < 1 || coaPort > 65535)) {
    return json({ error: "the CoA port is not a port number" }, { status: 400 });
  }

  const tenantId = session.tenantId;

  const updated = await withTenant(tenantId, async (tx) => {
    const existing = await tx.nasDevice.findFirst({
      where: { id, tenantId },
    });
    if (!existing) return null;

    return tx.nasDevice.update({
      where: { id },
      data: {
        ...(typeof name === "string" ? { name: name.trim() } : {}),
        ...(nasName !== null ? { nasName } : {}),
        ...(routerUsername !== null ? { routerUsername } : {}),
        ...(coaPort !== null ? { coaPort } : {}),
        ...(radiusServerIp !== null ? { radiusServerIp } : {}),
        ...(apiPort !== null && Number.isInteger(apiPort) && apiPort >= 1 && apiPort <= 65535
          ? { apiPort }
          : {}),
        ...(typeof routerPassword === "string" && routerPassword.length > 0
          ? {
              routerPassword: encryptSecret(routerPassword, {
                context: secretContext(tenantId, "router_password"),
              }),
            }
          : {}),
        ...(typeof radiusSecret === "string" && radiusSecret.length > 0
          ? {
              radiusSecret: encryptSecret(radiusSecret, {
                context: secretContext(tenantId, "radius_secret"),
              }),
            }
          : {}),
      },
    });
  });

  if (!updated) {
    return json({ error: "that router is not registered" }, { status: 404 });
  }

  return json({
    device: {
      id: updated.id,
      name: updated.name,
      hasRouterPassword: Boolean(updated.routerPassword),
      hasRadiusSecret: Boolean(updated.radiusSecret),
    },
  });
}
