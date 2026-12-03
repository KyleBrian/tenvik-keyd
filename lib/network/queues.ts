/**
 * Speed shaping for hotspot subscribers.
 *
 * THE GAP THIS CLOSES
 *
 * The platform projects a plan's speed into the RADIUS reply attribute
 * `Mikrotik-Rate-Limit`. That attribute only takes effect on PPPoE.
 *
 * A hotspot user gets NO shaped speed at all, however much the plan says.
 * The subscription is created, the RADIUS row is written, the customer
 * dials in and gets the full line speed — and the console says they are
 * on a 2 Mbps package. The customer notices in the first week, and the
 * operator has a billing dispute they cannot win, because the platform
 * told the customer they were on a 2 Mbps package and the router gave
 * them the whole pipe.
 *
 * This is the most commercially serious gap in the platform, because a
 * hotspot package is usually the cheapest thing an ISP sells and the most
 * likely to be sold at a rate the line cannot actually deliver.
 *
 * WHY A QUEUE AND NOT A RADIUS ATTRIBUTE
 *
 * A MikroTik simple queue is a per-IP rate limit that lives on the router:
 *
 *     /queue simple add name=<subscriber> target=<ip> max-limit=<up>/<down>
 *
 * It applies to hotspot traffic, to PPPoE traffic, to anything passing
 * through that address. It is the mechanism MikroTik operators actually
 * use for this.
 *
 * THE RATE DIRECTION — THE ONE PLACE IT IS WRITTEN
 *
 * MikroTik's `max-limit` is "target-upload/target-download", both from the
 * CLIENT's point of view.
 *
 * The RADIUS attribute `Mikrotik-Rate-Limit` is "rx/tx", where rx is the
 * client's UPLOAD and tx is the client's DOWNLOAD — so the two strings
 * carry the same two numbers in OPPOSITE order.
 *
 * Getting this backwards is the single most common cause of "the speeds
 * are backwards", and it is invisible in testing because a test that
 * asserts the wrong order asserts it just as confidently.
 *
 * So the conversion lives here, once, in one function, with the direction
 * spelled out. Everything else in the platform calls it.
 *
 * THE QUEUE NAME
 *
 * The name is derived from the subscriber, the same way the RADIUS
 * username is derived — so the same derivation can find and remove the
 * queue later. A queue that cannot be found cannot be removed, and a
 * queue that cannot be removed is a subscriber who keeps their old speed
 * forever after a plan change.
 *
 * The name also carries a short tenant discriminator. Two operators can
 * both have a subscriber called "acc0001" — an account number means
 * nothing outside the operator that issued it — and a shared router, or a
 * queue list read across tenants, would otherwise let one operator's
 * removal touch another operator's queue.
 */

import { createHash } from "node:crypto";
import { toMikrotikRateLimit } from "@/lib/ledger/ledger";

/**
 * The characters a queue name may contain.
 *
 * RouterOS accepts most characters in a name, but a name with a space or a
 * comma breaks the command it is embedded in, and a name that is too long
 * is silently truncated — which would make two different subscribers share
 * one queue.
 */
const MAX_QUEUE_NAME_LENGTH = 48;

/**
 * The queue name for a subscriber.
 *
 * The derivation is deterministic and reversible enough to be found again:
 * the same subscriber always produces the same queue name, on every
 * machine, in every process. That is what makes removal work.
 *
 * @param radiusUsername the subscriber's username, as it is in FreeRADIUS
 * @param tenantId       the operator, so two operators' subscribers never collide
 */
export function queueNameFor(
  radiusUsername: string,
  tenantId?: string,
): string {
  const stem = radiusUsername.trim();
  if (stem.length === 0) {
    throw new Error("A queue name cannot be derived from an empty username");
  }

  // The discriminator is derived from the tenant, not from a counter or a
  // random value. A random discriminator would make the queue impossible
  // to find again, and a counter would not survive a restart.
  const discriminator = tenantId
    ? createHash("sha256").update(tenantId).digest("hex").slice(0, 6)
    : "shared";

  const safe = stem.replace(/[^a-zA-Z0-9._-]/g, "-");
  const name = `tenvik-${discriminator}-${safe}`;

  // Truncation happens on the SAFE portion, and the discriminator is kept,
  // so two long usernames in different tenants still differ. The trailing
  // hash is what keeps two long usernames in the SAME tenant apart.
  if (name.length <= MAX_QUEUE_NAME_LENGTH) return name;

  const suffix = createHash("sha256").update(stem).digest("hex").slice(0, 8);
  const head = name.slice(0, MAX_QUEUE_NAME_LENGTH - suffix.length - 1);
  return `${head}-${suffix}`;
}

/**
 * The `max-limit` string for a plan's speeds.
 *
 * MikroTik's `max-limit` is "target-upload/target-download", from the
 * client's point of view.
 *
 * So a plan of 2 Mbps down and 512 Kbps up becomes "512k/2M". The download
 * is SECOND, which is the opposite of the RADIUS attribute's order, and
 * that asymmetry is the whole reason this function exists.
 *
 * THE CONVERSION IS NOT REPEATED HERE
 *
 * `toMikrotikRateLimit()` in lib/ledger/ledger.ts already produces this
 * exact string, and the RADIUS projection path already uses it. So this
 * calls it rather than formatting the numbers again.
 *
 * Two formatters for the same value is how they drift: one gets fixed to
 * handle a rounding case, the other does not, and now the PPPoE path and
 * the hotspot path disagree about what a 1.5 Mbps plan looks like on the
 * router. There is one formatter and both paths use it.
 */
export function maxLimitString(
  downloadKbps: number,
  uploadKbps: number,
): string {
  return toMikrotikRateLimit(downloadKbps, uploadKbps);
}

/**
 * The hotspot user profile name for a plan.
 *
 * A profile carries the rate and the session limit, so a plan change is
 * one profile edit rather than a rewrite of every voucher on the router.
 */
export function profileNameFor(planSlug: string): string {
  const safe = planSlug.trim().replace(/[^a-zA-Z0-9._-]/g, "-");
  return `tenvik-${safe}`.slice(0, MAX_QUEUE_NAME_LENGTH);
}

/**
 * A subscriber's address, as seen by the router.
 *
 * A simple queue is per-IP, so the address has to be known before the
 * queue can be written. It comes from the live session if there is one —
 * that is the address the traffic actually arrives with — and from the
 * subscriber's allocated static address otherwise.
 */
export interface QueueTarget {
  address: string;
  /** Where the address came from. */
  source: "session" | "allocation" | "none";
}

/**
 * Find a subscriber's address on the router.
 *
 * The live session wins, because it is the address the traffic is
 * arriving with right now. A static allocation is the fallback, for a
 * subscriber who has never connected since the address was assigned.
 */
export function resolveQueueTarget(params: {
  sessions: Array<Record<string, unknown>>;
  /** The address the subscriber was allocated, if any. */
  allocatedAddress?: string | null;
}): QueueTarget {
  for (const session of params.sessions) {
    const address = session["address"];
    if (typeof address === "string" && address.trim().length > 0) {
      return { address: address.trim(), source: "session" };
    }
  }

  if (
    params.allocatedAddress &&
    params.allocatedAddress.trim().length > 0
  ) {
    return {
      address: params.allocatedAddress.trim(),
      source: "allocation",
    };
  }

  return { address: "", source: "none" };
}

/**
 * The comment written onto a queue.
 *
 * It says what the queue is and who it belongs to, so an operator reading
 * the router's queue list can tell a platform-managed queue from one they
 * made by hand — and can see which subscriber it belongs to.
 */
export function queueComment(
  subscriberLabel: string,
  planName: string,
): string {
  return `tenvik:${subscriberLabel}:${planName}`;
}


/**
 * Simple queues do not shape FastTracked connections. If an enabled
 * fasttrack-connection filter rule exists, callers must report the
 * enforcement as degraded instead of claiming that a fair-use throttle
 * was applied to all subscriber traffic.
 */
export function hasActiveFastTrackRule(
  rules: Array<Record<string, unknown>>,
): boolean {
  return rules.some((rule) => {
    const action = String(rule.action ?? "").toLowerCase();
    const disabled = String(rule.disabled ?? "false").toLowerCase();
    return (
      action === "fasttrack-connection" &&
      disabled !== "true" &&
      disabled !== "yes"
    );
  });
}
