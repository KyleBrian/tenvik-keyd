/**
 * The state of a connection.
 *
 * WHY THERE ARE THREE STATES AND NOT TWO
 *
 * The operator's complaint is one sentence long and very specific:
 * "my customer says the internet is not working, but the router is up and
 * the session is live."
 *
 * A console that says "online" for that session has told the operator
 * nothing. The session IS live — the router is counting bytes on it — but
 * the subscriber's allowance ran out at midnight, so every packet the
 * customer sends is dropped on the way out. From the customer's side the
 * internet is dead; from the router's side the session is perfect.
 *
 * So "online" is not one state. It is two:
 *
 *   online   the session is live and the subscriber is entitled to service
 *   expired  the session is live and the subscriber is NOT entitled to
 *            service — their period ran out, or their account is suspended
 *
 * And the third state is the one the router's own table cannot tell us
 * about: a client that is known but not connected.
 *
 *   offline  the client is known (a lease, an allocation, a MAC on the
 *            subscription) and there is no live session for it
 *
 * The point of separating them is the routing of the operator's next
 * action. "Online" needs nothing. "Expired" needs a payment or a
 * reactivation. "Offline" needs someone to go and look at the client.
 * A console that collapses the three into a single "connected" flag
 * cannot tell the operator which of those three conversations they are
 * about to have.
 *
 * WHY THE ENTITLEMENT IS DECIDED FROM THE BILLING RECORD, NOT THE ROUTER
 *
 * Because only the billing record knows whether the subscriber has paid.
 * The router knows a session is open; it does not know whether the
 * account behind it is in good standing. The FreeRADIUS reply attributes
 * carry the policy, but the platform's own record of the subscription's
 * period is the authority the operator already trusts — the same one the
 * invoice screen uses.
 *
 * So the router answers "is there a session?" and the billing record
 * answers "is that session allowed to pass traffic?", and the state is
 * the two answers together.
 */

import { normaliseMac } from "./session-log";

/**
 * The three states a connection can be in.
 *
 * `offline` — known but not connected.
 * `online`  — connected, and entitled to service.
 * `expired` — connected, and NOT entitled to service.
 */
export type ConnectionState = "offline" | "online" | "expired";

/**
 * The subscription facts the entitlement is decided from.
 *
 * These are the columns the billing screens already use. Nothing here is
 * derived from the router.
 */
export interface EntitlementFacts {
  /** active | grace | pending | suspended | expired | cancelled | terminated */
  status: string;
  /** A trial is entitled to service until the trial ends, not until the cycle. */
  isTrial: boolean;
  trialEndsAt: Date | null;
  /** The end of the paid period. */
  currentPeriodEnd: Date;
}

/**
 * Has this subscriber's allowance run out?
 *
 * Four separate things can end a subscriber's entitlement, and they are
 * checked in the order an operator would think about them:
 *
 *   1. The account is not in a state that is served at all. A suspended
 *      or cancelled account has no internet whether or not the period
 *      date has passed.
 *
 *   2. The trial is over. A trial that has ended is expired even
 *      though the subscription's own period may run further ahead.
 *
 *   3. The paid period has run out. This is the ordinary case: the
 *      subscriber paid until midnight and the router is still holding
 *      their session.
 *
 * A subscription in `grace` is still entitled. Grace is the period the
 * platform gives a customer whose payment is late but who has not been
 * cut off — serving them during grace is the whole point of grace, so
 * treating it as expired would disconnect every customer the platform
 * is being lenient with.
 */
export function entitlementHasEnded(
  facts: EntitlementFacts,
  now: Date = new Date(),
): boolean {
  const served: string[] = ["active", "grace", "pending"];

  if (!served.includes(facts.status)) return true;

  // Grace is explicit leniency. A subscriber in grace is late, and the
  // platform has decided to keep serving them — so the period date
  // having passed is exactly what grace exists to cover, and it does
  // not end the entitlement.
  if (facts.status === "grace") return false;

  if (facts.isTrial) {
    // A trial with no end date is not a trial we can expire.
    if (facts.trialEndsAt && facts.trialEndsAt.getTime() <= now.getTime()) {
      return true;
    }
    // A trial inside its own window is entitled, even though the
    // subscription's period end is the billing cycle's end.
    return false;
  }

  return facts.currentPeriodEnd.getTime() <= now.getTime();
}

/**
 * The state of one connection.
 *
 * The two questions are independent and both are needed:
 *
 *   - is there a live session?  (the router's answer)
 *   - is that session entitled to pass traffic?  (the billing record's answer)
 */
export function classifyConnection(input: {
  /** Is there a live session right now? */
  live: boolean;
  /** Has the subscriber's allowance run out? */
  expired: boolean;
}): ConnectionState {
  if (!input.live) return "offline";
  return input.expired ? "expired" : "online";
}

/**
 * The counts the console shows.
 *
 * Every number on the screen is one of these three, and the total is
 * their sum, so the three figures can always be checked against each
 * other.
 */
export interface ConnectionCounts {
  online: number;
  expired: number;
  offline: number;
  total: number;
}

/**
 * Count the states.
 */
export function summariseConnections(
  states: ConnectionState[],
): ConnectionCounts {
  const counts: ConnectionCounts = {
    online: 0,
    expired: 0,
    offline: 0,
    total: states.length,
  };

  for (const state of states) {
    if (state === "online") counts.online += 1;
    else if (state === "expired") counts.expired += 1;
    else counts.offline += 1;
  }

  return counts;
}

// ---------------------------------------------------------------------------
// The clients
// ---------------------------------------------------------------------------

/**
 * One sighting of a client on a router.
 *
 * A client can be seen in more than one place, and the places disagree:
 * the lease table says 10.44.0.37 is on this MAC, the session log says
 * the MAC was on 10.44.0.41 last week, and the subscriber record says
 * the MAC belongs to one person.
 */
export interface ClientObservation {
  macAddress: string | null;
  ipAddress: string | null;
  /** The name the client asked for, when it asked for one. */
  hostname?: string | null;
  /**
   * Where the sighting came from: dhcp | session | subscription |
   * allocation. Kept so the console can say how it knows.
   */
  source: "dhcp" | "session" | "subscription" | "allocation";
}

/**
 * A client, with everything known about it in one place.
 */
export interface MergedClient {
  /** The MAC, when there is one. */
  macAddress: string | null;
  /** Every address this client has been seen on. */
  ipAddresses: string[];
  /** Every name this client has asked for. */
  hostnames: string[];
  /** Where the sightings came from, without duplicates. */
  sources: ClientObservation["source"][];
}

/**
 * The key a sighting is filed under.
 *
 * The MAC is the key when there is one, because a MAC does not change
 * when a DHCP lease moves, while an address does. The address is the key
 * when there is no MAC, because that is still a way of telling two
 * sightings apart.
 *
 * A sighting with neither cannot be merged with anything and cannot be
 * told apart from anything else, so it is dropped rather than shown as a
 * row of blanks.
 */
function clientKey(observation: ClientObservation): string | null {
  const mac = normaliseMac(observation.macAddress ?? undefined);
  if (mac) return `mac:${mac}`;

  const ip = observation.ipAddress?.trim();
  if (ip) return `ip:${ip.toLowerCase()}`;

  return null;
}

/**
 * Merge every sighting of the clients on one router.
 *
 * The order the sightings arrive in does not matter, and the same MAC
 * seen in three places is one client with three facts about it — not
 * three clients.
 */
export function mergeClientObservations(
  observations: ClientObservation[],
): MergedClient[] {
  const byKey = new Map<string, MergedClient>();
  const order: string[] = [];

  for (const observation of observations) {
    const key = clientKey(observation);
    if (!key) continue;

    let client = byKey.get(key);
    if (!client) {
      client = {
        macAddress: normaliseMac(observation.macAddress ?? undefined),
        ipAddresses: [],
        hostnames: [],
        sources: [],
      };
      byKey.set(key, client);
      order.push(key);
    }

    // A later sighting may carry the MAC where an earlier one did not.
    if (!client.macAddress) {
      client.macAddress = normaliseMac(observation.macAddress ?? undefined);
    }

    const ip = observation.ipAddress?.trim();
    if (ip && !client.ipAddresses.includes(ip)) client.ipAddresses.push(ip);

    const hostname = observation.hostname?.trim();
    if (hostname && !client.hostnames.includes(hostname)) {
      client.hostnames.push(hostname);
    }

    if (!client.sources.includes(observation.source)) {
      client.sources.push(observation.source);
    }
  }

  return order.map((key) => byKey.get(key)!);
}

// ---------------------------------------------------------------------------
// The presentation helpers
// ---------------------------------------------------------------------------

/**
 * A number of bytes, in the units a person reads.
 *
 * BigInt because the counters are BigInt. A float would lose the last
 * bytes of a petabyte, and the platform has no idea how big a petabyte
 * is until an operator's customers have used one.
 */
export function formatBytes(bytes: bigint): string {
  const negative = bytes < 0n;
  const value = negative ? -bytes : bytes;

  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let amount = Number(value);
  let unit = 0;

  while (amount >= 1024 && unit < units.length - 1) {
    amount /= 1024;
    unit += 1;
  }

  const text = unit === 0 ? `${amount}` : amount.toFixed(1);
  return `${negative ? "-" : ""}${text} ${units[unit]}`;
}

/**
 * A rate in bits per second, in the units a person reads.
 */
export function formatRate(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return "0 bps";
  if (bps < 1000) return `${Math.round(bps)} bps`;
  if (bps < 1_000_000) return `${(bps / 1000).toFixed(1)} Kbps`;
  if (bps < 1_000_000_000) return `${(bps / 1_000_000).toFixed(1)} Mbps`;
  return `${(bps / 1_000_000_000).toFixed(2)} Gbps`;
}

/**
 * A duration in seconds, in words.
 *
 * "3 minutes" is something an operator can act on. "184 seconds" is a
 * number they have to translate.
 */
export function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "just now";

  if (seconds < 60) return `${Math.floor(seconds)} seconds`;

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"}`;

  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"}`;
}

/**
 * The plain-language sentence for a state.
 *
 * The wording is the point. "expired" on its own is a platform word; the
 * operator needs to be told what is happening and what to do about it.
 */
export function describeConnectionState(state: ConnectionState): string {
  if (state === "online") return "Connected and in credit";
  if (state === "expired") return "Connected, but the internet has expired";
  return "Not connected";
}
