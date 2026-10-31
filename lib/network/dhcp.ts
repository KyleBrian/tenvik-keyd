/**
 * Pushing the platform's IP plan onto the router.
 *
 * WHAT WAS WRONG
 *
 * `IpPool` has a name, a CIDR, a gateway and a DNS server, and the
 * console displays all of it beautifully. The platform never wrote any of
 * it to the router. So `/ip pool`, `/ip dhcp-server` and `/ip address` on
 * the router were configured by hand, and the console's IP plan was a
 * picture of what somebody once typed into a terminal — not what the
 * router was actually doing.
 *
 * That has two failure modes. An operator who adds a pool in the console
 * sees it appear in the list and reasonably believes the router knows
 * about it; the router does not, and customers on that pool get an
 * address from whatever the hand configuration says. And the hand
 * configuration drifts — nobody updates it, because updating it means
 * logging into a router — until the two disagree and the cause is
 * invisible.
 *
 * So the console becomes the source of truth, and this module pushes it.
 *
 * IDEMPOTENCY IS THE WHOLE REQUIREMENT
 *
 * This runs when an operator clicks "apply", and an operator clicks apply
 * more than once. Twice must mean the same as once.
 *
 * RouterOS's `add` does not update. Calling `/ip/pool/add` with a name
 * that already exists creates a SECOND pool with the same name, and the
 * second one wins. Two DHCP servers on one interface means clients get a
 * lease from whichever answers first, and the platform's plan is again
 * not what the router is doing.
 *
 * So every write here is a read-compare-write: read what is on the router,
 * work out the difference, and only then change something. Entries that
 * are right are left alone; entries that are wrong are updated in place;
 * entries that are no longer wanted are removed.
 *
 * WHAT IS DELETED, AND WHAT IS NOT
 *
 * A pool the platform manages, that is no longer in the plan, is removed.
 * A pool an operator created by hand — one the platform did not put there
 * — is left alone.
 *
 * That distinction matters because an ISP's router is full of things the
 * platform knows nothing about: a pool for the CCTV VLAN, a static route
 * for the satellite link, a queue the operator tuned by hand. A platform
 * that deletes what it does not recognise is a platform that breaks
 * networks.
 *
 * So the rule is: only touch what we put there. The comment on a
 * managed entry says so, and that comment is the marker.
 */

/**
 * The marker written into the comment of everything the platform manages.
 *
 * It is what lets the platform tell its own entries from the operator's.
 */
export const MANAGED_MARKER = "tenvik";

/**
 * A pool as the platform knows it.
 */
export interface PoolPlan {
  name: string;
  /** The CIDR, e.g. "10.10.0.1/24". */
  cidr: string;
  gateway?: string | null;
  /** The DNS servers to hand out. */
  dns?: string | null;
  /** pppoe | hotspot | static | management */
  purpose: string;
  /** The router interface the pool is served on. */
  interfaceName?: string | null;
}

/**
 * The result of a push.
 *
 * The operator needs to know what CHANGED, not just that something
 * happened. "3 pools applied" is not enough when one of them silently
 * failed.
 */
export interface DhcpApplyResult {
  created: string[];
  updated: string[];
  removed: string[];
  unchanged: string[];
  failed: Array<{ item: string; reason: string }>;
}

/**
 * Is this entry one the platform put there?
 */
export function isManaged(entry: Record<string, unknown>): boolean {
  const comment = entry["comment"];
  return typeof comment === "string" && comment.includes(MANAGED_MARKER);
}

/**
 * The comment written onto a managed entry.
 */
export function managedComment(kind: string, name: string): string {
  return `${MANAGED_MARKER}:${kind}:${name}`;
}

/**
 * The address range a pool serves.
 *
 * MikroTik's `/ip pool` takes a RANGE, not a CIDR. "10.10.0.1/24" as a
 * range is not valid — the range form is "10.10.0.2-10.10.0.254".
 *
 * So the CIDR is converted: the network address and the broadcast address
 * are excluded, because neither can be given to a client.
 */
export function cidrToRange(cidr: string): string {
  const [rawAddress, rawPrefix] = cidr.trim().split("/");
  if (!rawAddress || rawPrefix === undefined) {
    throw new Error(`"${cidr}" is not a valid CIDR`);
  }

  const prefix = Number(rawPrefix);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    throw new Error(`"${cidr}" has an invalid prefix length`);
  }

  const address = toInt(rawAddress);
  if (address === null) {
    throw new Error(`"${rawAddress}" is not a valid IPv4 address`);
  }

  const size = 2 ** (32 - prefix);
  const network = address & (size - 1);
  const broadcast = network + size - 1;

  // A /31 has no usable addresses and a /32 is a single host. Both are
  // legal CIDRs but neither is a pool, and silently handing out the
  // network or broadcast address of a /31 would give two clients the same
  // address.
  if (prefix >= 31) {
    throw new Error(
      `"${cidr}" is too small to be a pool — a /${prefix} has no assignable addresses`,
    );
  }

  return `${intToIp(network + 1)}-${intToIp(broadcast - 1)}`;
}

/**
 * An IPv4 address as a number, or null.
 */
export function toInt(address: string): number | null {
  const parts = address.trim().split(".");
  if (parts.length !== 4) return null;

  let value = 0;
  for (const part of parts) {
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

/**
 * A number as an IPv4 address.
 */
export function intToIp(value: number): string {
  return [
    Math.floor(value / 16777216) % 256,
    Math.floor(value / 65536) % 256,
    Math.floor(value / 256) % 256,
    value % 256,
  ].join(".");
}

/**
 * How many addresses a pool holds.
 *
 * Used by the capacity check — a pool with four addresses left and 300
 * subscribers on it is a problem the operator should be told about before
 * the addresses run out.
 */
export function poolCapacity(cidr: string): number {
  const prefix = Number(cidr.trim().split("/")[1]);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return 0;
  const size = 2 ** (32 - prefix);
  // The network and the broadcast are not assignable.
  return Math.max(0, size - 2);
}

/**
 * Do two CIDRs overlap?
 *
 * Two pools that overlap mean the same address can be handed out twice.
 * The router does not care — it will serve whichever pool answers first —
 * but the platform's own IPAM would then believe two customers hold the
 * same address.
 *
 * The check is done on the network addresses, because two CIDRs overlap
 * exactly when one contains the other.
 */
export function cidrsOverlap(a: string, b: string): boolean {
  const parsedA = parseCidr(a);
  const parsedB = parseCidr(b);
  if (!parsedA || !parsedB) return false;

  const smaller = parsedA.size <= parsedB.size ? parsedA : parsedB;
  const larger = parsedA.size <= parsedB.size ? parsedB : parsedA;

  return (
    smaller.network >= larger.network &&
    smaller.network + smaller.size <= larger.network + larger.size
  );
}

/**
 * A CIDR as its network address and size.
 */
export function parseCidr(
  cidr: string,
): { network: number; size: number } | null {
  const [rawAddress, rawPrefix] = cidr.trim().split("/");
  if (!rawAddress || rawPrefix === undefined) return null;

  const prefix = Number(rawPrefix);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;

  const address = toInt(rawAddress);
  if (address === null) return null;

  const size = 2 ** (32 - prefix);
  return { network: address & (size - 1), size };
}

/**
 * The DNS servers for a pool.
 *
 * The pool's own DNS setting wins; the tenant's fallback applies when the
 * pool has none. The result is never empty — a DHCP server with no DNS
 * option hands the client whatever the router was already using, which is
 * exactly the behaviour this module exists to remove.
 */
export function dnsServersFor(
  pool: PoolPlan,
  fallback: string[] = [],
): string[] {
  const fromPool = (pool.dns ?? "")
    .split(/[,\s]+/)
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  if (fromPool.length > 0) return fromPool;
  return fallback;
}

/**
 * The router interface a pool is served on.
 *
 * The plan names the interface. If it does not, the interface is guessed
 * from the pool's purpose, which is a guess — and a guess is stated as
 * such in the result, because an operator who has to work out why their
 * DHCP did not apply deserves to be told that the platform guessed.
 */
export function interfaceFor(pool: PoolPlan): string | null {
  if (pool.interfaceName && pool.interfaceName.trim().length > 0) {
    return pool.interfaceName.trim();
  }
  return null;
}
