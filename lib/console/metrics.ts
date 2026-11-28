/**
 * The four metrics the subscribers page leads with.
 *
 * The console used to show all twenty-five of them as a wall of tiles
 * above the list the operator came for, which pushed the list three
 * screens down. These four answer "what needs me now" at a glance: who
 * is on the network, who is paying, who is about to lapse, and who has
 * already.
 *
 * Nothing is deleted. The other twenty-one stay one click away in the
 * "All metrics" menu, and every tile is still a link that filters the
 * table below it.
 */
export const PRIMARY_METRICS = [
  "online",
  "active_subscription",
  "expiring_4_days",
  "expired",
] as const;

export type PrimaryMetric = (typeof PRIMARY_METRICS)[number];

/**
 * The same four, as a set.
 *
 * A const tuple's `includes` only accepts the tuple's own element type, so
 * asking it about the wider metric union is a type error. A set of strings
 * answers the same question without the narrowing.
 */
const PRIMARY_SET: ReadonlySet<string> = new Set(PRIMARY_METRICS);

export function isPrimaryMetric(key: string): key is PrimaryMetric {
  return PRIMARY_SET.has(key);
}
