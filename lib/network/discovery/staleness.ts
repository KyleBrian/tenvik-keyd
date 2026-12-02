/**
 * Scope the stale-device pass to the network a discovery actually covered.
 *
 * A seed-router run is not a complete inventory of its site: it sees only
 * the neighbours visible from that router. Site runs cover all active
 * routers at the site, and subnet runs cover the exact host list swept.
 * Never let a partial or narrow run make unrelated devices look offline.
 */
export type DiscoveryScopeKind = "seed" | "site" | "subnet";

export function staleDiscoveryScopeWhere(
  scope: DiscoveryScopeKind,
  siteId: string | null,
  subnetHosts: string[] = [],
): Record<string, unknown> | null {
  if (scope === "site" && siteId) {
    return { siteId };
  }

  if (scope === "subnet" && subnetHosts.length > 0) {
    return { ipAddress: { in: [...new Set(subnetHosts)] } };
  }

  // A seed sees one router's neighbourhood, not the whole site. There is
  // no persisted router-of-origin field yet, so stale marking is unsafe.
  return null;
}
