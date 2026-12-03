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


export interface StaleDiscoveryUpdateArgs {
  where: { tenantId: string } & StaleDiscoveryWhere;
  data: {
    status: "unreachable";
    statusReason: string;
  };
}

/**
 * Run the exact stale-device write only when every collector completed and
 * the request represents a complete site inventory. The callback boundary
 * makes the production update filter directly testable without Prisma.
 */
export async function reconcileStaleDiscoveryDevices(
  input: Omit<StaleDiscoveryUpdateInput, "collectorsComplete"> & {
    tenantId: string;
    outcomes: Array<{ ok: boolean }>;
  },
  updateMany: (args: StaleDiscoveryUpdateArgs) => Promise<unknown>,
): Promise<StaleDiscoveryWhere | null> {
  const collectorsComplete =
    input.outcomes.length > 0 && input.outcomes.every((outcome) => outcome.ok);
  const where = staleDiscoveryUpdateWhere({
    scope: input.scope,
    siteId: input.siteId,
    touchedIds: input.touchedIds,
    collectorsComplete,
  });
  if (!where) return null;

  await updateMany({
    where: { tenantId: input.tenantId, ...where },
    data: {
      status: "unreachable",
      statusReason:
        "the device was not seen in the latest complete discovery of this site",
    },
  });
  return where;
}
