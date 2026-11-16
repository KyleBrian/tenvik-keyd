/**
 * Subscriber metrics.
 *
 * WHAT THIS IS
 *
 * The numbers an ISP manager watches, and the rule that every one of them
 * is a set rather than a count. A number that cannot be opened is a
 * decoration: "5 expiring today" is only useful if pressing it shows the
 * five.
 *
 * So every metric here is a predicate over a subscriber, and the page
 * filters the table with the same predicate it counted with. The count and
 * the list cannot disagree, because they are the same question asked
 * twice.
 *
 * WHY THE DEFINITIONS ARE WHAT THEY ARE
 *
 * "Online" and "connected without internet" are the pair an operator
 * actually needs, and they are the pair that is easy to get wrong. A
 * session can be alive on the router while the subscriber's period has run
 * out: the CPE keeps its PPPoE session and the subscriber gets nothing.
 * That is the single most common complaint an ISP gets, and it is not
 * visible in a list of "active subscriptions", because the subscription IS
 * active — it has simply not been paid for.
 *
 * So:
 *
 *   online                 there is a live session right now
 *   connected, no internet live session, but the period has ended or the
 *                          subscriber has no traffic: the line is up and
 *                          the service is not
 *   offline                no live session
 *
 * EVERY WINDOW IS CALENDAR HONEST
 *
 * "This month" is the calendar month, "last month" is the one before it,
 * and "last 30 days" is a rolling window. They are not the same length and
 * an operator comparing "96 this month" with "112 last month" needs to
 * know which is which.
 */

/** How long a RADIUS session can sit without an accounting update before it is presumed dead. */
export const SESSION_TIMEOUT_MS = 6 * 60 * 60 * 1000;

/** A subscriber, and everything the metrics need to know about them. */
export interface SubscriberFacts {
  id: string;
  accountNumber: string;
  name: string;
  /** The subscription's own status: active, grace, trial, suspended, expired, cancelled. */
  status: string;
  isTrial: boolean;
  /** When they joined. */
  createdAt: Date;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  endedAt: Date | null;
  /** The most recent network session, whenever it was. */
  lastSessionAt: Date | null;
  /** A session that is alive right now, with where it came from. */
  liveSession: {
    startedAt: Date;
    ipAddress: string | null;
    macAddress: string | null;
    bytesIn: bigint;
  } | null;
  bytesIn: bigint;
  bytesOut: bigint;
  sessionCount: number;
  /** The last settled payment, and whether it was paid before the period began. */
  lastPaymentAt: Date | null;
  paidInAdvance: boolean;
  priceMinor: bigint;
}

/** Every metric the panel offers. */
export type SubscriberMetric =
  | "all"
  | "online"
  | "connected_no_internet"
  | "offline"
  | "active_subscription"
  | "active_last_month"
  | "active_this_month"
  | "seen_last_month"
  | "seen_this_month"
  | "expired_last_30_days"
  | "disabled"
  | "deleted"
  | "renewed_today"
  | "advance_renewals"
  | "expired"
  | "dormant"
  | "expiring_today"
  | "expiring_4_days"
  | "expired_4_days";

export interface MetricDefinition {
  key: SubscriberMetric;
  label: string;
  /** One line, in the operator's language, saying what the number means. */
  note: string;
  /** Which group the metric belongs to, so the panel can be read in blocks. */
  group: "state" | "movement" | "money" | "time";
}

/**
 * The metrics, in the order they are read.
 *
 * The order is the argument: what the subscriber is now, then how the book
 * is moving, then what it cost, then what is about to happen.
 */
export const METRICS: MetricDefinition[] = [
  { key: "online", label: "Online", note: "A live session right now", group: "state" },
  { key: "connected_no_internet", label: "Connected, no internet", note: "The line is up and the service is not", group: "state" },
  { key: "offline", label: "Offline", note: "No session on the network", group: "state" },
  { key: "active_subscription", label: "Active subscription", note: "In service and being billed", group: "state" },
  { key: "disabled", label: "Disabled", note: "Switched off or suspended", group: "state" },
  { key: "deleted", label: "Deleted", note: "Removed from service", group: "state" },
  { key: "dormant", label: "Dormant", note: "Active, but nothing for a month", group: "state" },

  { key: "active_this_month", label: "Active this month", note: "In service during this calendar month", group: "movement" },
  { key: "active_last_month", label: "Active last month", note: "In service during last calendar month", group: "movement" },
  { key: "seen_this_month", label: "Seen this month", note: "On the network during this month", group: "movement" },
  { key: "seen_last_month", label: "Seen last month", note: "On the network during last month", group: "movement" },

  { key: "renewed_today", label: "Renewed today", note: "Paid for today", group: "money" },
  { key: "advance_renewals", label: "Advance renewals", note: "Paid for a period that has not started", group: "money" },
  { key: "expired", label: "Expired", note: "The paid period has run out", group: "money" },

  { key: "expiring_today", label: "Expiring today", note: "The last day of the paid period", group: "time" },
  { key: "expiring_4_days", label: "Expiring in 4 days", note: "The next four days", group: "time" },
  { key: "expired_4_days", label: "Expired in 4 days", note: "Ran out in the last four days", group: "time" },
  { key: "expired_last_30_days", label: "Expired, last 30 days", note: "Ran out in the last month", group: "time" },
];

const DAY = 86400000;

/** Midnight UTC on the first of the month `monthsAgo` months before `now`. */
export function startOfMonth(now: Date, monthsAgo = 0): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1),
  );
}

/** The first moment of tomorrow, in UTC. */
export function startOfTomorrow(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  );
}

/** Is there a live session right now? */
export function isOnline(facts: SubscriberFacts, now: Date): boolean {
  if (!facts.liveSession) return false;
  return now.getTime() - facts.liveSession.startedAt.getTime() < SESSION_TIMEOUT_MS;
}

/**
 * Online, and getting nothing.
 *
 * Two ways to be in this state: the paid period has run out while the
 * session stayed up, or the session is up and has moved no bytes at all.
 * Both look identical to the customer and neither looks right in a list of
 * active subscriptions.
 */
export function isConnectedWithoutInternet(
  facts: SubscriberFacts,
  now: Date,
): boolean {
  if (!isOnline(facts, now)) return false;
  const live = facts.liveSession;
  if (!live) return false;
  if (facts.currentPeriodEnd.getTime() <= now.getTime()) return true;
  // A session that has been up for half an hour and moved nothing at all
  // is a line that is up and carrying nothing. The half hour is there so
  // that somebody who has just connected — and has not asked for
  // anything yet — is not mistaken for somebody who is being billed for
  // a service they are not getting.
  return (
    live.bytesIn === 0n &&
    now.getTime() - live.startedAt.getTime() > 30 * 60 * 1000
  );
}

/** Was the subscriber in service during the given calendar month? */
function activeInMonth(facts: SubscriberFacts, monthStart: Date): boolean {
  const monthEnd = new Date(
    Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1),
  );
  // Their paid period overlaps the month, or they joined during it.
  if (
    facts.currentPeriodStart.getTime() < monthEnd.getTime() &&
    facts.currentPeriodEnd.getTime() > monthStart.getTime()
  ) {
    return true;
  }
  if (facts.createdAt >= monthStart && facts.createdAt < monthEnd) return true;
  return false;
}

/** Were they seen on the network during the given calendar month? */
function seenInMonth(facts: SubscriberFacts, monthStart: Date): boolean {
  if (!facts.lastSessionAt) return false;
  const monthEnd = new Date(
    Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1),
  );
  return facts.lastSessionAt >= monthStart && facts.lastSessionAt < monthEnd;
}

/**
 * Does this subscriber belong to the metric?
 *
 * One predicate for the whole set of metrics, so the count on the panel
 * and the rows in the table below it are the same question.
 */
export function matchesMetric(
  facts: SubscriberFacts,
  metric: SubscriberMetric,
  now: Date,
): boolean {
  switch (metric) {
    case "all":
      return true;

    case "online":
      return isOnline(facts, now);

    case "connected_no_internet":
      return isConnectedWithoutInternet(facts, now);

    case "offline":
      return !isOnline(facts, now);

    case "active_subscription":
      return facts.status === "active" || facts.status === "grace";

    case "active_this_month":
      return activeInMonth(facts, startOfMonth(now, 0));

    case "active_last_month":
      return activeInMonth(facts, startOfMonth(now, 1));

    case "seen_this_month":
      return seenInMonth(facts, startOfMonth(now, 0));

    case "seen_last_month":
      return seenInMonth(facts, startOfMonth(now, 1));

    case "disabled":
      return facts.status === "disabled" || facts.status === "suspended";

    case "deleted":
      return facts.status === "cancelled" || facts.status === "deleted";

    case "dormant":
      // In service, and nothing seen on the network for a month.
      if (facts.status !== "active" && facts.status !== "grace") return false;
      if (!facts.lastSessionAt) return true;
      return now.getTime() - facts.lastSessionAt.getTime() > 30 * DAY;

    case "renewed_today":
      return (
        facts.lastPaymentAt !== null &&
        facts.lastPaymentAt.getTime() >= startOfTomorrow(now).getTime() - DAY
      );

    case "advance_renewals":
      return facts.paidInAdvance;

    case "expired":
      return (
        facts.currentPeriodEnd.getTime() <= now.getTime() &&
        (facts.status === "expired" || facts.status === "active")
      );

    case "expiring_today":
      return (
        facts.currentPeriodEnd.getTime() > now.getTime() &&
        facts.currentPeriodEnd.getTime() <= startOfTomorrow(now).getTime()
      );

    case "expiring_4_days":
      return (
        facts.currentPeriodEnd.getTime() > startOfTomorrow(now).getTime() &&
        facts.currentPeriodEnd.getTime() <= startOfTomorrow(now).getTime() + 4 * DAY
      );

    case "expired_4_days":
      return (
        facts.currentPeriodEnd.getTime() <= now.getTime() &&
        facts.currentPeriodEnd.getTime() > now.getTime() - 4 * DAY
      );

    case "expired_last_30_days":
      return (
        facts.currentPeriodEnd.getTime() <= now.getTime() &&
        facts.currentPeriodEnd.getTime() > now.getTime() - 30 * DAY
      );

    default:
      return false;
  }
}

/** How many subscribers are in the metric. */
export function countMetric(
  facts: SubscriberFacts[],
  metric: SubscriberMetric,
  now: Date,
): number {
  return facts.filter((f) => matchesMetric(f, metric, now)).length;
}

/** The subscribers in the metric. */
export function selectMetric(
  facts: SubscriberFacts[],
  metric: SubscriberMetric,
  now: Date,
): SubscriberFacts[] {
  return facts.filter((f) => matchesMetric(f, metric, now));
}

// ---------------------------------------------------------------------------
// The windows
// ---------------------------------------------------------------------------

export type SalesWindow = "today" | "yesterday" | "this_week" | "this_month" | "last_month";

export interface SalesWindowDefinition {
  key: SalesWindow;
  label: string;
  /** The start of the window, and the end (exclusive). */
  bounds: (now: Date) => { from: Date; to: Date };
}

/**
 * The five windows the sales figures are quoted over.
 *
 * "This week" starts on Monday, because that is the week an operator
 * thinks in. "This month" is the calendar month. "Today" and "yesterday"
 * are the local day, not a rolling 24 hours, because the question "did we
 * sell anything today" is about a day.
 */
export const SALES_WINDOWS: SalesWindowDefinition[] = [
  {
    key: "today",
    label: "Today",
    bounds: (now) => ({
      from: new Date(startOfTomorrow(now).getTime() - DAY),
      to: startOfTomorrow(now),
    }),
  },
  {
    key: "yesterday",
    label: "Yesterday",
    bounds: (now) => ({
      from: new Date(startOfTomorrow(now).getTime() - 2 * DAY),
      to: new Date(startOfTomorrow(now).getTime() - DAY),
    }),
  },
  {
    key: "this_week",
    label: "This week",
    bounds: (now) => {
      // Monday. getUTCDay() is 0 for Sunday, so Sunday is treated as the
      // seventh day of the week rather than the first.
      const daysSinceMonday = (now.getUTCDay() + 6) % 7;
      const monday = startOfTomorrow(now).getTime() - daysSinceMonday * DAY;
      return { from: new Date(monday), to: startOfTomorrow(now) };
    },
  },
  {
    key: "this_month",
    label: "This month",
    bounds: (now) => ({ from: startOfMonth(now, 0), to: startOfTomorrow(now) }),
  },
  {
    key: "last_month",
    label: "Last month",
    bounds: (now) => ({
      from: startOfMonth(now, 1),
      to: startOfMonth(now, 0),
    }),
  },
];

/** How many sales fell inside a window, and what they were worth. */
export function salesInWindow(
  sales: Array<{ at: Date; amountMinor: bigint }>,
  window: SalesWindow,
  now: Date,
): { count: number; amountMinor: bigint } {
  const definition = SALES_WINDOWS.find((w) => w.key === window)!;
  const { from, to } = definition.bounds(now);
  let count = 0;
  let amountMinor = 0n;
  for (const sale of sales) {
    if (sale.at >= from && sale.at < to) {
      count += 1;
      amountMinor += sale.amountMinor;
    }
  }
  return { count, amountMinor };
}

/** Registrations — new subscribers — over the same five windows. */
export function registrationsInWindow(
  facts: SubscriberFacts[],
  window: SalesWindow,
  now: Date,
): number {
  const definition = SALES_WINDOWS.find((w) => w.key === window)!;
  const { from, to } = definition.bounds(now);
  return facts.filter((f) => f.createdAt >= from && f.createdAt < to).length;
}

/**
 * The subscribers who have made the most login requests.
 *
 * "Login requests" is the number of times the platform asked a subscriber
 * to prove who they are — the portal, the OTP, the hotspot sign-in. It is
 * the first thing an operator looks at when a customer says the system is
 * "not letting me in".
 */
export function topLoginRequests(
  facts: SubscriberFacts[],
  limit = 5,
): Array<{ facts: SubscriberFacts; requests: number }> {
  return [...facts]
    .sort((a, b) => b.sessionCount - a.sessionCount)
    .slice(0, limit)
    .map((f) => ({ facts: f, requests: f.sessionCount }));
}
