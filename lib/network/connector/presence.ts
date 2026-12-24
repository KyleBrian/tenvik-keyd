/**
 * One answer to "is this connector working now".
 *
 * The connector row keeps whatever the last heartbeat wrote. A service that
 * stopped yesterday still has `status: "online"` in that row, so reading
 * the column tells you what was true then, not what is true now. A
 * connector is live only when it checked in inside the freshness window.
 *
 * Every screen and every write path asks this function instead of reading
 * `status` on its own, so a stale check-in reads as offline in all of them.
 */

/** A connector is stale when it has not checked in inside this window. */
export const CONNECTOR_FRESHNESS_MS = 120_000;

export type ConnectorPresence = "online" | "offline" | "pending" | "revoked";

export interface ConnectorPresenceInput {
  status: string | null;
  lastSeenAt: Date | string | null;
  revokedAt?: Date | string | null;
}

export function connectorPresence(
  connector: ConnectorPresenceInput,
  now: Date = new Date(),
): ConnectorPresence {
  if (connector.revokedAt || connector.status === "revoked") return "revoked";
  if (connector.status === "pending" && !connector.lastSeenAt) return "pending";
  if (!connector.lastSeenAt) return "offline";

  const seen =
    connector.lastSeenAt instanceof Date
      ? connector.lastSeenAt
      : new Date(connector.lastSeenAt);
  if (Number.isNaN(seen.getTime())) return "offline";

  return now.getTime() - seen.getTime() <= CONNECTOR_FRESHNESS_MS
    ? "online"
    : "offline";
}
