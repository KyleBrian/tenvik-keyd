/**
 * Scope stale-device reconciliation to a network the run actually covered.
 *
 * A seed-router run is not a complete inventory of its site: it sees only
 * neighbours visible from that router. Site runs cover all active routers
 * at the site. Subnet runs cover the exact hosts swept, but a responding
 * non-MikroTik host must not be labelled unreachable just because it was
 * not one of the routers the sweep identifies.
 */
export type DiscoveryScopeKind = "seed" | "site" | "subnet";

export interface StaleDiscoveryUpdateInput {
  scope: DiscoveryScopeKind;
  siteId: string | null;
  subnetHosts: string[];
  responsiveHosts: string[];
  touchedIds: string[];
  collectorsComplete: boolean;
}

export interface StaleDiscoveryWhere {
  siteId?: string;
  ipAddress?: { in: string[]; notIn?: string[] };
  id?: { notIn: string[] };
  status: { in: string[] };
}

/**
 * Build the exact Prisma filter for a stale-device update, or null when the
 * run cannot safely establish reachability for a complete scope.
 */
export function staleDiscoveryUpdateWhere(
  input: StaleDiscoveryUpdateInput,
): StaleDiscoveryWhere | null {
  if (!input.collectorsComplete) return null;

  const where: Omit<StaleDiscoveryWhere, "status"> = {};

  if (input.scope === "site" && input.siteId) {
    where.siteId = input.siteId;
  } else if (input.scope === "subnet" && input.subnetHosts.length > 0) {
    where.ipAddress = {
      in: [...new Set(input.subnetHosts)],
      ...(input.responsiveHosts.length > 0
        ? { notIn: [...new Set(input.responsiveHosts)] }
        : {}),
    };
  } else {
    // A seed sees one router's neighbourhood, not the whole site. There is
    // no persisted router-of-origin field yet, so stale marking is unsafe.
    return null;
  }

  if (input.touchedIds.length > 0) {
    where.id = { notIn: [...new Set(input.touchedIds)] };
  }

  return {
    ...where,
    status: { in: ["discovered", "unsupported"] },
  };
}
