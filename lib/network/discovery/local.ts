/**
 * The networks this machine is on.
 *
 * WHY THIS EXISTS
 *
 * The discovery needs a starting point, and the obvious starting point is
 * a router the platform already manages. But the FIRST router is the
 * exception — there is none yet.
 *
 * And that first one is the important one. It is the moment the operator
 * decides whether this platform is any good, and it is the moment they
 * are standing in front of a box with a laptop plugged into it.
 *
 * They should not have to work out what their own subnet is. In most
 * deployments the platform is running on the same LAN as the router, or
 * the technician's laptop is, and the subnet is right there in the
 * operating system's network settings.
 *
 * So the platform looks at its own interfaces and offers the private
 * ranges it is on. The technician picks one with a click instead of
 * typing it.
 *
 * IT NEVER OFFERS A PUBLIC RANGE
 *
 * A sweep of an address that is not on the operator's own network is a
 * port scan of somebody else's, and the platform does not do that. Only
 * the private ranges are offered, and the sweep itself refuses anything
 * else.
 */

import { networkInterfaces } from "node:os";
import { isPrivateAddress } from "../discover";

/** One private network the platform can see. */
export interface LocalNetwork {
  /** The CIDR, e.g. "192.168.1.0/24". */
  cidr: string;
  /** The address of this machine on that network. */
  address: string;
  /** The interface the address is on. */
  interface: string;
}

/**
 * The private networks this machine is on.
 *
 * Only IPv4, and only the private ranges. A machine on a public address
 * has no private network to sweep, and offering one would be offering a
 * scan of somebody else's.
 *
 * The ranges are deduplicated, because a machine with two interfaces on
 * the same network — a laptop with both Wi-Fi and Ethernet on the same
 * subnet, which is common — would otherwise be offered the same sweep
 * twice.
 */
export function localPrivateNetworks(): LocalNetwork[] {
  const interfaces = networkInterfaces();
  const seen = new Set<string>();
  const networks: LocalNetwork[] = [];

  for (const [name, addresses] of Object.entries(interfaces)) {
    for (const address of addresses ?? []) {
      // IPv6 is not swept. The sweep is IPv4 and the private ranges are
      // IPv4 ranges.
      if (address.family !== "IPv4") continue;
      if (address.internal) continue;

      const cidr = cidrFor(address.address);
      if (!cidr) continue;

      // Only the private ranges. This is the rule that keeps the
      // platform from offering a scan of somebody else's network.
      if (!isPrivateAddress(address.address)) continue;

      if (seen.has(cidr)) continue;
      seen.add(cidr);

      networks.push({ cidr, address: address.address, interface: name });
    }
  }

  return networks;
}

/**
 * The private ranges as plain CIDR strings, for a caller that only wants
 * the list.
 */
export function localPrivateCidrs(): string[] {
  return localPrivateNetworks().map((network) => network.cidr);
}

/**
 * The /24 around an address.
 *
 * The platform cannot know the operator's real subnet mask — that is in
 * the router's configuration, and reading it needs the router. So the
 * /24 is offered as the most likely answer, and the technician can widen
 * or narrow it.
 *
 * A /24 is also the size a sweep can do in a reasonable time: 254
 * addresses, five ports each, a small pool of workers. A /16 would be
 * 65,000 addresses, which is a port scan of the whole private range and
 * is not something to offer by accident.
 */
function cidrFor(address: string): string | null {
  const parts = address.trim().split(".");
  if (parts.length !== 4) return null;

  const numbers = parts.map((p) => Number.parseInt(p, 10));
  if (numbers.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;

  const third = numbers[2]!;
  return `${numbers[0]}.${numbers[1]}.${third}.0/24`;
}

/**
 * The ranges to offer when there is nothing else to go on.
 *
 * The private ranges a small operator is most likely to have, so that the
 * first run is one click even on a machine whose own interface cannot be
 * seen — which is the case when the platform runs in a datacentre and the
 * router is at a branch office.
 */
export function suggestedRanges(): string[] {
  return [
    "192.168.88.0/24",
    "192.168.1.0/24",
    "192.168.0.0/24",
    "10.0.0.0/24",
    "10.0.1.0/24",
    "172.16.0.0/24",
  ];
}
