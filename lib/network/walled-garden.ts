/**
 * The hotspot walled garden.
 *
 * THE PROBLEM IT SOLVES
 *
 * A hotspot customer who has bought a voucher and wants to buy the next
 * one needs to reach the payment provider. The customer portal needs to
 * be reachable so the subscriber can see their balance. Neither is
 * reachable during the phase where MikroTik is deciding whether to
 * authenticate them.
 *
 * Without a walled garden, this is a deadlock:
 *
 *   - The customer opens the voucher purchase page.
 *   - The page asks the payment provider to push an STK.
 *   - The provider's host is not in the walled garden, so the request is
 *     blocked until the session is established.
 *   - The session is not established because the customer has not paid.
 *
 * The customer cannot pay, so they cannot get online, so they cannot pay.
 * The voucher counter becomes a place where a walk-in customer is told to
 * "try again later".
 *
 * MikroTik's solution is the walled garden: a list of destinations that
 * are allowed through before the session is fully established.
 *
 * WHAT GOES IN IT
 *
 *   - The platform's own domain, from APP_URL. The customer portal and the
 *     voucher purchase page live there.
 *   - The payment provider's hosts, so the STK push can be made.
 *
 * WHAT DOES NOT
 *
 * The walled garden is a hole in the hotspot's access control. Every entry
 * is a destination a not-yet-paying customer can reach. So the list is
 * kept as short as it can be, and nothing is added "just in case".
 *
 * The payment provider's hosts are the part that needs care. Safaricom's
 * hosts are stable, but the list has to come from configuration rather
 * than from a guess, because a host that resolves everywhere is not a
 * host that can be walled-gardened.
 */

/**
 * The hosts that are always in the walled garden.
 *
 * These are the payment providers whose STK push and callback have to work
 * for a customer who has not yet paid.
 *
 * The list is deliberately short and deliberately overridable. Every entry
 * is a destination a not-yet-paying customer can reach, so nothing is added
 * "just in case" — a deployment whose provider uses different hosts passes
 * them through `extraHosts`.
 */
export const PAYMENT_HOSTS = [
  "api.safaricom.co.ke",
  "sandbox.safaricom.co.ke",
];

/**
 * The walled garden's hosts, from the platform's own configuration.
 *
 * The platform's domain comes from APP_URL, because that is where the
 * customer portal and the voucher store actually live — a hardcoded
 * hostname would be wrong for every deployment except one.
 */
export function walledGardenHosts(options: {
  appUrl?: string | null;
  /** Hosts the deployment has configured. */
  extraHosts?: string[];
}): string[] {
  const hosts = new Set<string>();

  const appUrl = (options.appUrl ?? process.env.APP_URL ?? "").trim();
  if (appUrl.length > 0) {
    try {
      const host = new URL(appUrl).hostname;
      if (host.length > 0) hosts.add(host);
    } catch {
      // An unparseable APP_URL is not fatal here. The walled garden is
      // written from whatever hosts could be determined, and the operator
      // sees the list in the preview before applying it.
    }
  }

  for (const host of PAYMENT_HOSTS) {
    if (typeof host === "string" && host.includes(".")) hosts.add(host);
  }

  for (const host of options.extraHosts ?? []) {
    const trimmed = host.trim();
    if (trimmed.length > 0) hosts.add(trimmed);
  }

  return [...hosts].sort();
}

/**
 * The walled-garden entry for a host.
 *
 * MikroTik's `dst-host` matches a hostname, an IP, or a regular
 * expression. A plain hostname is the right form here: it is readable in
 * the router's own interface, and it does not accidentally match more than
 * intended the way a broad regular expression does.
 */
export function walledGardenEntry(host: string): string {
  return host.trim();
}

/**
 * What the walled garden looks like now, and what it would look like
 * after an apply.
 *
 * The operator sees this before applying, because the walled garden is
 * access control: an entry that is added by mistake is a hole that stays
 * open until somebody notices.
 */
export interface WalledGardenPreview {
  current: string[];
  desired: string[];
  toAdd: string[];
  toRemove: string[];
  unchanged: string[];
}

/**
 * Work out the difference between the walled garden as it is and as it
 * should be.
 *
 * The removal list only contains entries the platform manages. An entry
 * an operator added by hand is left alone — the same rule the DHCP apply
 * follows, and for the same reason.
 */
export function previewWalledGarden(
  current: Array<Record<string, unknown>>,
  desired: string[],
): WalledGardenPreview {
  const currentHosts = current
    .map((entry) => entry["dst-host"])
    .filter((value): value is string => typeof value === "string");

  const managed = current.filter((entry) => {
    const comment = entry["comment"];
    return typeof comment === "string" && comment.includes("tenvik");
  });

  const managedHosts = managed
    .map((entry) => entry["dst-host"])
    .filter((value): value is string => typeof value === "string");

  const desiredSet = new Set(desired);

  return {
    current: currentHosts,
    desired,
    toAdd: desired.filter((host) => !currentHosts.includes(host)),
    // Only what we put there is removed.
    toRemove: managedHosts.filter((host) => !desiredSet.has(host)),
    unchanged: desired.filter((host) => currentHosts.includes(host)),
  };
}
