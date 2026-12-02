/**
 * Scope stale-device reconciliation to a complete site inventory.
 *
 * A seed run sees only one router's neighbourhood. A subnet sweep identifies
 * MikroTik management interfaces, not every kind of live device on that
 * subnet. Neither is sufficient evidence to mark other saved devices offline.
 */
export type DiscoveryScopeKind = "seed" | "site" | "subnet";

export interface StaleDiscoveryUpdateInput {
  scope: DiscoveryScopeKind;
  siteId: string | null;
  touchedIds: string[];
  collectorsComplete: boolean;
}

export interface StaleDiscoveryWhere {
  siteId: string;
  id?: { notIn: string[] };
  status: { in: string[] };
}

/**
 * Build the exact Prisma filter for a stale-device update, or null when the
 * run cannot safely establish reachability for the complete site.
 */
export function staleDiscoveryUpdateWhere(
  input: StaleDiscoveryUpdateInput,
): StaleDiscoveryWhere | null {
  if (!input.collectorsComplete || input.scope !== "site" || !input.siteId) {
    return null;
  }

  return {
    siteId: input.siteId,
    ...(input.touchedIds.length > 0
      ? { id: { notIn: [...new Set(input.touchedIds)] } }
      : {}),
    status: { in: ["discovered", "unsupported"] },
  };
}
