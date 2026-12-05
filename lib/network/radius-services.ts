import { withTenant } from "@/lib/db";
import type { RadiusService } from "@/lib/network/routeros";

/** Map the access methods actually assigned to a NAS to RouterOS RADIUS services. */
export function radiusServicesForAccessTypes(accessTypes: readonly string[]): RadiusService[] {
  if (accessTypes.length === 0) return ["ppp", "hotspot"];
  const services = new Set<RadiusService>();
  for (const accessType of accessTypes) {
    if (accessType === "hotspot") services.add("hotspot");
    else services.add("ppp");
  }
  return [...services];
}

/**
 * Return only the access services represented by subscribers assigned to this
 * NAS. A subscriber without an explicit NAS is included when this is the
 * unique active router at the subscriber's site. A new router with no assigned
 * subscribers is prepared for the two currently supported access methods.
 */
export async function radiusServicesForNas(
  tenantId: string,
  nasDeviceId: string,
): Promise<RadiusService[]> {
  const { device, subscriptions } = await withTenant(tenantId, async (tx) => {
    const device = await tx.nasDevice.findFirst({
      where: { id: nasDeviceId, tenantId, isActive: true },
      select: { siteId: true, vendor: true },
    });
    if (!device) return { device: null, subscriptions: [] };
    if (device.vendor.toLowerCase() !== "mikrotik") {
      throw new Error(`Tenvik's RouterOS RADIUS wiring currently supports MikroTik only, not ${device.vendor}.`);
    }

    const siteNasCount = device.siteId
      ? await tx.nasDevice.count({
          where: { tenantId, siteId: device.siteId, isActive: true },
        })
      : 0;
    const tenantNasCount = device.siteId
      ? 0
      : await tx.nasDevice.count({ where: { tenantId, isActive: true } });
    const where = device.siteId && siteNasCount === 1
      ? {
          tenantId,
          OR: [
            { nasDeviceId },
            { nasDeviceId: null, siteId: device.siteId },
          ],
        }
      : !device.siteId && tenantNasCount === 1
        ? {
            tenantId,
            OR: [
              { nasDeviceId },
              { nasDeviceId: null, siteId: null },
            ],
          }
        : { tenantId, nasDeviceId };

    const subscriptions = await tx.subscription.findMany({
      where,
      select: { accessType: true },
    });
    return { device, subscriptions };
  });

  if (!device) return [];
  return radiusServicesForAccessTypes(subscriptions.map((subscription) => subscription.accessType));
}
