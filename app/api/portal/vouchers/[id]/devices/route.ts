import { z } from "zod";
import { json } from "@/lib/http";
import { audit, type AuditContext } from "@/lib/audit";
import { getPortalSession } from "@/lib/portal/session";
import { hotspotEntryIdsForDevice, normaliseMacAddress } from "@/lib/portal/devices";
import { withTenant } from "@/lib/db";
import { isPrismaUniqueConstraintError } from "@/lib/db/prisma-errors";
import { resolveRouter } from "@/lib/network/router-target";
import { RouterOsClient } from "@/lib/network/routeros";

export const dynamic = "force-dynamic";

const AddDevice = z.object({
  macAddress: z.string().min(1).max(64),
  name: z.string().trim().max(60).optional(),
});

const RemoveDevice = z.object({
  deviceId: z.string().uuid(),
});

function portalAuditContext(
  session: { tenantId: string },
  request: Request,
): AuditContext {
  return {
    tenantId: session.tenantId,
    actorIdentityId: null,
    actorStaffId: null,
    actorRole: "customer_portal",
    ip: null,
    userAgent: request.headers.get("user-agent"),
    requestId: null,
  };
}

async function ownedVoucher(tenantId: string, customerId: string, voucherId: string) {
  return withTenant(tenantId, (tx) =>
    tx.voucher.findFirst({
      where: {
        id: voucherId,
        tenantId,
        usedById: customerId,
        accessType: "hotspot",
      },
      select: {
        id: true,
        radiusUsername: true,
        plan: { select: { maxDevices: true } },
        batch: { select: { nasDeviceId: true } },
      },
    }),
  );
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getPortalSession();
  if (!session) return json({ error: "Sign in to manage your voucher devices." }, { status: 401 });

  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return json({ error: "That voucher ID is invalid." }, { status: 400 });
  }
  const parsed = AddDevice.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return json({ error: "Enter a valid MAC address and an optional device name." }, { status: 400 });
  }

  const macAddress = normaliseMacAddress(parsed.data.macAddress);
  if (!macAddress) {
    return json({ error: "That MAC address is not valid. Use AA:BB:CC:DD:EE:FF format." }, { status: 400 });
  }

  // A customer may only register a station that is currently connected
  // under this voucher's exact RouterOS username. A syntactically valid
  // MAC, or a MAC seen under somebody else's account, proves no ownership.
  const voucherForVerification = await ownedVoucher(
    session.tenantId,
    session.customerId,
    id,
  );
  if (!voucherForVerification) {
    return json({ error: "That active voucher is not on this account." }, { status: 404 });
  }

  const assignedRouterId = voucherForVerification.batch?.nasDeviceId ??
    await withTenant(session.tenantId, async (tx) =>
      (await tx.subscription.findFirst({
        where: {
          tenantId: session.tenantId,
          radiusUsername: voucherForVerification.radiusUsername,
        },
        select: { nasDeviceId: true },
      }))?.nasDeviceId ?? null,
    );
  const routers = await withTenant(session.tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: {
        tenantId: session.tenantId,
        isActive: true,
        ...(assignedRouterId ? { id: assignedRouterId } : {}),
      },
      select: { id: true, name: true },
    }),
  );
  if (routers.length === 0) {
    return json(
      { error: "No active assigned MikroTik router is available to verify this device." },
      { status: 503 },
    );
  }

  let liveSessionVerified = false;
  let routerCheckFailed = false;
  for (const router of routers) {
    const resolved = await resolveRouter(session.tenantId, router.id);
    if (!resolved.ok) {
      routerCheckFailed = true;
      continue;
    }

    const client = new RouterOsClient({
      host: resolved.router.host,
      username: resolved.router.username,
      password: resolved.router.password,
      timeoutMs: 8000,
    });
    try {
      await client.login();
      const active = await client.activeHotspotUsers();
      if (
        hotspotEntryIdsForDevice(
          active,
          voucherForVerification.radiusUsername,
          macAddress,
        ).length > 0
      ) {
        liveSessionVerified = true;
        break;
      }
    } catch {
      routerCheckFailed = true;
    } finally {
      client.close();
    }
  }

  if (!liveSessionVerified) {
    return json(
      {
        error: routerCheckFailed
          ? "The router could not be checked; the device was not registered."
          : "Connect this device with the voucher first, then register it from the customer portal.",
      },
      { status: routerCheckFailed ? 503 : 409 },
    );
  }

  const result = await withTenant(session.tenantId, async (tx) => {
    // Serialise slot allocation for this voucher. Without the row lock,
    // two simultaneous requests could both observe the same free slot.
    await tx.$queryRaw`SELECT id FROM public.vouchers
      WHERE tenant_id = ${session.tenantId}::uuid AND id = ${id}::uuid
      FOR UPDATE`;

    const voucher = await tx.voucher.findFirst({
      where: {
        id,
        tenantId: session.tenantId,
        usedById: session.customerId,
        status: "active",
        accessType: "hotspot",
        expiresAt: { gt: new Date() },
      },
      select: { id: true, plan: { select: { maxDevices: true } } },
    });
    if (!voucher) return { kind: "missing" as const };

    const existing = await tx.customerDevice.findFirst({
      where: { tenantId: session.tenantId, macAddress },
    });
    if (existing) {
      if (existing.customerId !== session.customerId) {
        return { kind: "owned-elsewhere" as const };
      }
      if (existing.voucherId === voucher.id) {
        return { kind: "already-linked" as const };
      }
      if (existing.voucherId) {
        return { kind: "linked-elsewhere" as const };
      }
    }

    const linkedCount = await tx.customerDevice.count({
      where: { tenantId: session.tenantId, voucherId: voucher.id },
    });
    if (linkedCount >= voucher.plan.maxDevices) {
      return { kind: "limit" as const, maxDevices: voucher.plan.maxDevices };
    }

    const device = existing
      ? await tx.customerDevice.update({
          where: { id: existing.id },
          data: { voucherId: voucher.id, name: parsed.data.name?.trim() || existing.name },
          select: { id: true, macAddress: true },
        })
      : await tx.customerDevice.create({
          data: {
            tenantId: session.tenantId,
            customerId: session.customerId,
            voucherId: voucher.id,
            macAddress,
            name: parsed.data.name?.trim() || null,
          },
          select: { id: true, macAddress: true },
        });

    return { kind: "linked" as const, device };
  }).catch((error: unknown) => {
    // The tenant/MAC unique key arbitrates registrations racing across
    // different vouchers, whose voucher-row locks do not overlap.
    if (isPrismaUniqueConstraintError(error)) {
      return { kind: "registration-race" as const };
    }
    throw error;
  });

  if (result.kind === "registration-race") {
    return json({ error: "That device was registered by another request. Refresh the device list and try again." }, { status: 409 });
  }
  if (result.kind === "missing") return json({ error: "That active voucher is not on this account." }, { status: 404 });
  if (result.kind === "owned-elsewhere") return json({ error: "That device is already registered to another account." }, { status: 409 });
  if (result.kind === "linked-elsewhere") return json({ error: "Remove this device from its current voucher before linking it here." }, { status: 409 });
  if (result.kind === "limit") return json({ error: `This plan allows ${result.maxDevices} associated device(s).` }, { status: 409 });
  if (result.kind === "linked") {
    await audit(
      portalAuditContext(session, req),
      "voucher.device_linked",
      "voucher",
      id,
      {
        after: {
          customerId: session.customerId,
          deviceId: result.device.id,
          macAddress: result.device.macAddress,
        },
      },
    );
  }
  return json({ ok: true, device: result.kind === "linked" ? result.device : null });
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getPortalSession();
  if (!session) return json({ error: "Sign in to manage your voucher devices." }, { status: 401 });

  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return json({ error: "That voucher ID is invalid." }, { status: 400 });
  }
  const parsed = RemoveDevice.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return json({ error: "That device selection is invalid." }, { status: 400 });

  const voucher = await ownedVoucher(session.tenantId, session.customerId, id);
  if (!voucher) return json({ error: "That active voucher is not on this account." }, { status: 404 });

  const device = await withTenant(session.tenantId, (tx) =>
    tx.customerDevice.findFirst({
      where: {
        id: parsed.data.deviceId,
        tenantId: session.tenantId,
        customerId: session.customerId,
        voucherId: voucher.id,
      },
      select: { id: true, macAddress: true },
    }),
  );
  if (!device) return json({ error: "That device is not linked to this voucher." }, { status: 404 });

  // Disconnect the MAC from the router before releasing the slot. If a
  // router cannot be checked, leave the association in place rather than
  // claiming that an online device was safely removed.
  const targetRouterId = voucher.batch?.nasDeviceId ?? await withTenant(session.tenantId, async (tx) =>
    (await tx.subscription.findFirst({
      where: { tenantId: session.tenantId, radiusUsername: voucher.radiusUsername },
      select: { nasDeviceId: true },
    }))?.nasDeviceId ?? null,
  );
  const routers = await withTenant(session.tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: {
        tenantId: session.tenantId,
        isActive: true,
        ...(targetRouterId ? { id: targetRouterId } : {}),
      },
      select: { id: true, name: true },
    }),
  );

  // Never release a device slot unless at least one router could be checked.
  // This also covers an assigned router that has since been deactivated.
  if (routers.length === 0) {
    return json(
      {
        error: targetRouterId
          ? "The voucher's assigned router is not active or could not be found; the device was not removed."
          : "No active MikroTik router is available to verify this device; the device was not removed.",
      },
      { status: 503 },
    );
  }

  for (const router of routers) {
    const resolved = await resolveRouter(session.tenantId, router.id);
    if (!resolved.ok) {
      return json({ error: `Could not verify ${router.name}; the device was not removed.` }, { status: 503 });
    }

    const client = new RouterOsClient({
      host: resolved.router.host,
      username: resolved.router.username,
      password: resolved.router.password,
      timeoutMs: 8000,
    });
    try {
      await client.login();

      // Revoke remembered browser/MAC-cookie credentials first. Removing
      // only the active session would let the same device reconnect
      // automatically with a still-valid RouterOS cookie.
      const cookies = await client.command(["/ip/hotspot/cookie/print"]);
      const cookieIds = hotspotEntryIdsForDevice(
        cookies,
        voucher.radiusUsername,
        device.macAddress,
      );
      for (const cookieId of cookieIds) {
        await client.command(["/ip/hotspot/cookie/remove", `=.id=${cookieId}`]);
      }

      // Match both the voucher username and station MAC. A MAC by itself
      // must not disconnect a different account using the same station.
      const active = await client.activeHotspotUsers();
      const activeIds = hotspotEntryIdsForDevice(
        active,
        voucher.radiusUsername,
        device.macAddress,
      );
      for (const activeId of activeIds) {
        await client.command(["/ip/hotspot/active/remove", `=.id=${activeId}`]);
      }
    } catch {
      return json({ error: `Could not verify or disconnect the device on ${router.name}; it was not removed.` }, { status: 503 });
    } finally {
      client.close();
    }
  }

  await withTenant(session.tenantId, (tx) =>
    tx.customerDevice.updateMany({
      where: {
        id: device.id,
        tenantId: session.tenantId,
        customerId: session.customerId,
        voucherId: voucher.id,
      },
      data: { voucherId: null },
    }),
  );
  await audit(
    portalAuditContext(session, req),
    "voucher.device_unlinked",
    "voucher",
    voucher.id,
    {
      after: {
        customerId: session.customerId,
        deviceId: device.id,
        macAddress: device.macAddress,
        disconnected: routers.length > 0,
      },
    },
  );

  return json({ ok: true, disconnected: routers.length > 0 });
}
