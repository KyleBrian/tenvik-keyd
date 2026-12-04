import { z } from "zod";
import { json } from "@/lib/http";
import { audit, type AuditContext } from "@/lib/audit";
import { getPortalSession } from "@/lib/portal/session";
import { hotspotEntryIdsForDevice, normaliseMacAddress } from "@/lib/portal/devices";
import { isPrismaUniqueConstraintError } from "@/lib/db/prisma-errors";
import { withTenant } from "@/lib/db";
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

  const existingDevice = await withTenant(session.tenantId, (tx) =>
    tx.customerDevice.findFirst({
      where: { tenantId: session.tenantId, macAddress },
      select: { id: true, customerId: true, voucherId: true, macAddress: true },
    }),
  );
  if (existingDevice?.customerId !== undefined) {
    if (existingDevice.customerId !== session.customerId) {
      return json({ error: "That device is already registered to another account." }, { status: 409 });
    }
    if (existingDevice.voucherId === id) {
      return json({ ok: true, device: { id: existingDevice.id, macAddress: existingDevice.macAddress } });
    }
    if (existingDevice.voucherId) {
      return json({ error: "Remove this device from its current voucher before linking it here." }, { status: 409 });
    }
  }

  // A customer-entered MAC is not proof of ownership. Require RouterOS to
  // show this exact voucher username and station MAC in an active session.
  const voucherScope = await withTenant(session.tenantId, (tx) =>
    tx.voucher.findFirst({
      where: {
        id,
        tenantId: session.tenantId,
        usedById: session.customerId,
        status: "active",
        accessType: "hotspot",
        expiresAt: { gt: new Date() },
      },
      select: {
        radiusUsername: true,
        batch: { select: { nasDeviceId: true } },
      },
    }),
  );
  if (!voucherScope) return json({ error: "That active voucher is not on this account." }, { status: 404 });

  const subscriptionRouterId = await withTenant(session.tenantId, async (tx) =>
    (await tx.subscription.findFirst({
      where: { tenantId: session.tenantId, radiusUsername: voucherScope.radiusUsername },
      select: { nasDeviceId: true },
    }))?.nasDeviceId ?? null,
  );
  const targetRouterId = voucherScope.batch?.nasDeviceId ?? subscriptionRouterId;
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
  if (routers.length === 0) {
    return json({ error: "The assigned access point could not be verified. Connect through your voucher router and try again." }, { status: 503 });
  }

  let verifiedOnRouter = false;
  let routerUnavailable = false;
  for (const router of routers) {
    const resolved = await resolveRouter(session.tenantId, router.id);
    if (!resolved.ok) {
      routerUnavailable = true;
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
      if (hotspotEntryIdsForDevice(active, voucherScope.radiusUsername, macAddress).length > 0) {
        verifiedOnRouter = true;
        break;
      }
    } catch {
      routerUnavailable = true;
    } finally {
      client.close();
    }
  }
  if (!verifiedOnRouter) {
    if (routerUnavailable) {
      return json({ error: "The access point could not be checked. The device was not registered." }, { status: 503 });
    }
    return json({ error: "Connect this device with the voucher first. Tenvik could not find its active router session." }, { status: 409 });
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
    if (isPrismaUniqueConstraintError(error)) {
      return { kind: "conflict" as const };
    }
    throw error;
  });

  if (result.kind === "conflict") {
    return json({ error: "That device was registered by another request. Refresh the voucher and try again." }, { status: 409 });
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

  let disconnected = false;
  let cookiesRevoked = 0;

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

      // RouterOS may silently log a device back in through a saved MAC or
      // HTTP cookie. Revoke those credentials before disconnecting its live
      // session, otherwise it can immediately reauthenticate.
      const cookies = await client.command(["/ip/hotspot/cookie/print"]);
      const cookieIds = hotspotEntryIdsForDevice(cookies, voucher.radiusUsername, device.macAddress);
      for (const cookieId of cookieIds) {
        await client.command(["/ip/hotspot/cookie/remove", `=.id=${cookieId}`]);
        cookiesRevoked++;
      }

      const active = await client.activeHotspotUsers();
      const activeIds = hotspotEntryIdsForDevice(active, voucher.radiusUsername, device.macAddress);
      for (const activeId of activeIds) {
        await client.command(["/ip/hotspot/active/remove", `=.id=${activeId}`]);
        disconnected = true;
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
        disconnected,
        cookiesRevoked,
      },
    },
  );

  return json({ ok: true, disconnected, cookiesRevoked });
}
