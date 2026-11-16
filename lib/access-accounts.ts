/**
 * The access accounts an operator manages.
 *
 * WHAT AN ACCESS ACCOUNT IS
 *
 * It is the username and the password a subscriber dials in with. In this
 * platform that pair is not a table of its own: it lives on the
 * subscription, in `radiusUsername` and `radiusPassword`, and the password
 * is encrypted at rest with APP_ENCRYPTION_KEY (see lib/credentials.ts).
 * The platform then projects the subscriber into FreeRADIUS and onto the
 * router.
 *
 * So this file does NOT define a new model. It reads the accounts that
 * already exist, works out what state each one is in, and filters and
 * summarises them for the console. Anything that writes goes through the
 * same paths the subscriber route uses, so an account made here and an
 * account made when a subscriber was added are the same thing afterwards.
 *
 * WHY A SEPARATE CONSOLE AND NOT THE ROUTER CONSOLE
 *
 * /dashboard/access is the router's view: it reads the MikroTik over
 * RouterOS and compares what is on the box with what the platform expects.
 * It answers "is the router in step with the records".
 *
 * This is the operator's view: it answers "which accounts do I have, which
 * of them are switched off, and where is the password for the customer who
 * has just phoned". Those are different questions, and the second one
 * must not depend on a router being reachable — a subscriber who cannot
 * connect is exactly the customer whose account the operator needs to see
 * when the router is down.
 *
 * HOW THE STATE OF AN ACCOUNT IS DECIDED
 *
 * There is no "disabled" column on the subscription, and there is not going
 * to be one: the platform already has a vocabulary for this and a second
 * one would be a second opinion about the same thing.
 *
 *   expired   the subscription has ended. There is nothing to connect to.
 *   disabled  access has been withdrawn — either the platform suspended
 *             the subscription, or the operator switched the account off
 *             and the projection was cleared.
 *   active    the subscription is in service and the account is projected.
 *   unknown   the subscription is in a state the platform does not
 *             recognise, so the platform will not guess.
 *
 * "Projected" means the row in `radius_provisions` still carries the
 * plan's attributes. The platform clears them when access is withdrawn,
 * and a projection with no attributes is an account that is switched off.
 */

import { withTenant } from "@/lib/db";
import { isAcceptableRadiusPassword } from "@/lib/radius/password";

// ---------------------------------------------------------------------------
// The shape of an account on the screen
// ---------------------------------------------------------------------------

export type AccountStatus = "active" | "disabled" | "expired" | "unknown";

/** One access account, as the console shows it. */
export interface AccessAccount {
  /** The subscription's id. This is what the row actions act on. */
  id: string;
  /** The username the subscriber dials in with. */
  username: string;
  /** The subscriber it belongs to. Null is shown as "unassigned". */
  subscriberName: string | null;
  /** The subscriber's account number, e.g. ACC-0001. */
  accountNumber: string | null;
  planId: string;
  planName: string;
  /** pppoe or hotspot. */
  accessType: string;
  /** The state of the account, as decided above. */
  status: AccountStatus;
  /** The subscription's own status, which is not the same thing. */
  subscriptionStatus: string;
  /** Is there a password stored for this account? */
  hasPassword: boolean;
  /** When the password was last set or reset, when the platform knows. */
  passwordChangedAt: Date | null;
  /** The last time the account was seen on the network. */
  lastLoginAt: Date | null;
  /** How many sessions the account has had. */
  sessions: number;
  bytesIn: bigint;
  bytesOut: bigint;
  /** The site the subscriber is on. */
  siteId: string | null;
  siteName: string | null;
  /** The router the account was last seen on, and the site that router serves. */
  lastSeenRouter: string | null;
  lastSeenSite: string | null;
  lastSeenAt: Date | null;
  /** When the subscription was created. */
  createdAt: Date;
  /** The provisioning state: applied, pending, failed or drifted. */
  provisionState: string | null;
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export interface AccountFilters {
  /** The account state to show. "all" means every one of them. */
  status: AccountStatus | "all";
  /** The site to show. */
  siteId: string | null;
  /** The plan to show. */
  planId: string | null;
  /** Only accounts that have never been seen on the network. */
  neverLoggedIn: boolean;
  /** Free text over the username and the subscriber's name. */
  search: string;
  /** pppoe or hotspot, or null for both. */
  accessType: string | null;
}

export const EMPTY_FILTERS: AccountFilters = {
  status: "all",
  siteId: null,
  planId: null,
  neverLoggedIn: false,
  search: "",
  accessType: null,
};

const ACCOUNT_STATUSES: AccountStatus[] = ["active", "disabled", "expired", "unknown"];

/**
 * Read the filters out of a query string.
 *
 * The console's filters are a GET form, so the filters ARE the URL. That
 * is deliberate: an operator can send a colleague the link to "the accounts
 * at Westlands that have never logged in", and it opens the same list.
 *
 * Every value is checked against what the platform knows. A hand-edited
 * URL is not an error; it is a filter that matches nothing, and it must
 * not become a way to make the page do something else.
 */
export function parseAccountFilters(
  params: Record<string, string | string[] | undefined>,
): AccountFilters {
  const first = (value: string | string[] | undefined): string => {
    const raw = Array.isArray(value) ? value[0] : value;
    return (raw ?? "").trim();
  };

  const status = first(params.status);
  const accessType = first(params.accessType);
  const search = first(params.q);

  return {
    status: ACCOUNT_STATUSES.includes(status as AccountStatus)
      ? (status as AccountStatus)
      : "all",
    siteId: first(params.site) || null,
    planId: first(params.plan) || null,
    neverLoggedIn: first(params.never) === "1",
    search: search.slice(0, 120),
    accessType:
      accessType === "pppoe" || accessType === "hotspot" ? accessType : null,
  };
}

/**
 * Apply the filters.
 *
 * The search is over the username and the subscriber's name, because those
 * are the two things an operator has when a customer rings: the name on
 * the bill, and the username they have been told to type.
 */
export function filterAccounts(
  accounts: AccessAccount[],
  filters: AccountFilters,
): AccessAccount[] {
  const needle = filters.search.toLowerCase();

  return accounts.filter((account) => {
    if (filters.status !== "all" && account.status !== filters.status) {
      return false;
    }
    if (filters.siteId && account.siteId !== filters.siteId) {
      return false;
    }
    if (filters.planId && account.planId !== filters.planId) {
      return false;
    }
    if (filters.accessType && account.accessType !== filters.accessType) {
      return false;
    }
    if (filters.neverLoggedIn && account.lastLoginAt !== null) {
      return false;
    }
    if (needle.length > 0) {
      const haystack = `${account.username} ${account.subscriberName ?? ""} ${
        account.accountNumber ?? ""
      }`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
}

// ---------------------------------------------------------------------------
// The summary strip
// ---------------------------------------------------------------------------

export interface AccountSummary {
  total: number;
  active: number;
  disabled: number;
  /** Accounts that have never been seen on the network. */
  neverLoggedIn: number;
  /** Accounts created in the last seven days. */
  newThisWeek: number;
  bytesIn: bigint;
  bytesOut: bigint;
}

/**
 * The numbers at the top of the console.
 *
 * The summary is over EVERY account, not over the filtered list. A filter
 * that changes the totals is a filter that can lie: an operator who
 * filtered to one site and saw "3 accounts" would be right about the
 * filter and wrong about the estate. The list says how many are showing;
 * the strip says how many there are.
 */
export function summariseAccounts(
  accounts: AccessAccount[],
  now: Date = new Date(),
): AccountSummary {
  const weekAgo = now.getTime() - 7 * 86400000;

  let active = 0;
  let disabled = 0;
  let neverLoggedIn = 0;
  let newThisWeek = 0;
  let bytesIn = 0n;
  let bytesOut = 0n;

  for (const account of accounts) {
    if (account.status === "active") active += 1;
    if (account.status === "disabled") disabled += 1;
    if (account.lastLoginAt === null) neverLoggedIn += 1;
    if (account.createdAt.getTime() >= weekAgo) newThisWeek += 1;
    bytesIn += account.bytesIn;
    bytesOut += account.bytesOut;
  }

  return {
    total: accounts.length,
    active,
    disabled,
    neverLoggedIn,
    newThisWeek,
    bytesIn,
    bytesOut,
  };
}

// ---------------------------------------------------------------------------
// Deciding the state of an account
// ---------------------------------------------------------------------------

export interface AccountStateInput {
  /** The subscription's own status. */
  subscriptionStatus: string;
  /** Is there a projection row for this account? */
  hasProjection: boolean;
  /** Does the projection still carry the plan's attributes? */
  projectionWithdrawn: boolean;
  /** Has the subscription ended? */
  ended: boolean;
}

/**
 * The state of an account.
 *
 * The order matters. An account whose subscriber has left is expired even
 * if it was also disabled on the way out — telling the operator "expired"
 * is the useful answer, because there is nothing to switch back on.
 */
export function deriveAccountStatus(input: AccountStateInput): AccountStatus {
  if (input.ended) return "expired";

  const status = input.subscriptionStatus.trim().toLowerCase();

  if (
    status === "suspended" ||
    status === "suspended_access" ||
    status === "terminated"
  ) {
    return "disabled";
  }

  // Access withdrawn by the operator: the projection was cleared, so the
  // account is on the platform but cannot authenticate.
  if (input.hasProjection && input.projectionWithdrawn) {
    return "disabled";
  }

  if (status === "active" || status === "grace" || status === "pending") {
    return "active";
  }

  return "unknown";
}

// ---------------------------------------------------------------------------
// Writing an account
// ---------------------------------------------------------------------------

/**
 * The username an account is allowed to have.
 *
 * The platform derives usernames from account numbers, and the result is
 * lower-case letters and digits: no spaces, no punctuation a subscriber
 * would mistype at the prompt. A hand-made account follows the same rule,
 * because a username that works in the database and not on the router is
 * the worst kind of bug.
 */
export function normaliseAccessUsername(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")
    .slice(0, 32);
}

export type AccessAccountDraft =
  | { ok: true; username: string }
  | { ok: false; error: string };

/**
 * Check the username of an account the operator is about to write.
 *
 * The failure is a sentence an operator can act on. "Invalid input" is
 * not a message; "That username is too short" is.
 */
export function validateAccessUsername(raw: string): AccessAccountDraft {
  if (raw.trim().length === 0) {
    return { ok: false, error: "Enter the username the subscriber dials in with." };
  }

  const username = normaliseAccessUsername(raw);

  if (username.length < 3) {
    return {
      ok: false,
      error:
        "That username is too short. Use at least three letters or digits, " +
        "with no spaces.",
    };
  }

  return { ok: true, username };
}

/**
 * Check a password the operator typed.
 *
 * The rule is the platform's own (at least eight characters, and not one
 * character repeated), so an account created here is as strong as one the
 * platform generated.
 */
export function validateAccessPassword(
  password: string,
): { ok: true } | { ok: false; error: string } {
  if (password.length === 0) {
    return { ok: false, error: "Enter a password for the account." };
  }

  if (!isAcceptableRadiusPassword(password)) {
    return {
      ok: false,
      error:
        "That password is too short, or is a single character repeated. " +
        "Use at least eight characters.",
    };
  }

  return { ok: true };
}

/**
 * Check an account the operator is about to write.
 *
 * Both halves at once, for the caller that has both.
 */
export function validateAccessAccountDraft(input: {
  username: string;
  password: string;
}): AccessAccountDraft {
  const username = validateAccessUsername(input.username);
  if (!username.ok) return username;

  const password = validateAccessPassword(input.password);
  if (!password.ok) return password;

  return username;
}

/**
 * Bytes, in the units a person reads.
 *
 * The counters are bigint, because a busy router's monthly total does not
 * fit in a float without losing the last digits. The conversion to a
 * human number happens here, once, at the edge.
 */
export function formatBytes(bytes: bigint): string {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  if (value < 1024 ** 4) return `${(value / 1024 ** 3).toFixed(1)} GB`;
  return `${(value / 1024 ** 4).toFixed(2)} TB`;
}

/**
 * A date, in the form the console uses everywhere else.
 *
 * "3 Mar 2025" for a date in the past, "never" for nothing. The operator is
 * reading a list, not doing arithmetic, so the year is there and the clock
 * is not.
 */
export function formatAccountDate(value: Date | null): string {
  if (!value) return "never";
  return value.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

// ---------------------------------------------------------------------------
// Reading the accounts
// ---------------------------------------------------------------------------

/**
 * Every access account on this operator's account.
 *
 * Three reads, and they are three because they answer three different
 * questions and come from three different tables:
 *
 *   subscriptions      the account itself: who it belongs to, its plan,
 *                      its site, its username and whether it has a password.
 *   network_session_logs  what the account has been doing: when it was last
 *                      seen, how many sessions it has had, how much it has
 *                      moved, and which router it was on.
 *   audit_logs         when the password was last set. The platform does
 *                      not keep a "password changed" column — it keeps the
 *                      record of the change itself, which is the same thing
 *                      and cannot drift out of step with it.
 */
export async function loadAccessAccounts(
  tenantId: string,
): Promise<AccessAccount[]> {
  return withTenant(tenantId, async (tx) => {
    const subscriptions = await tx.subscription.findMany({
      where: { tenantId },
      include: {
        customer: {
          select: { fullName: true, accountNumber: true },
        },
        plan: { select: { id: true, name: true } },
        site: { select: { id: true, name: true } },
        radiusProvision: {
          select: { state: true, attributes: true, appliedAt: true },
        },
      },
      orderBy: { radiusUsername: "asc" },
    });

    const sessionTotals = await tx.$queryRaw<
      Array<{
        subscriber_id: string;
        sessions: bigint;
        bytes_in: bigint;
        bytes_out: bigint;
        last_login: Date;
      }>
    >`
      SELECT subscriber_id,
             COUNT(*)::bigint              AS sessions,
             COALESCE(SUM(bytes_in), 0)::bigint  AS bytes_in,
             COALESCE(SUM(bytes_out), 0)::bigint AS bytes_out,
             MAX(started_at)               AS last_login
        FROM network_session_logs
       WHERE subscriber_id IS NOT NULL
       GROUP BY subscriber_id
    `;

    const lastSeen = await tx.$queryRaw<
      Array<{
        subscriber_id: string;
        router_name: string | null;
        site_name: string | null;
        started_at: Date;
      }>
    >`
      SELECT DISTINCT ON (l.subscriber_id)
             l.subscriber_id,
             d.name    AS router_name,
             st.name   AS site_name,
             l.started_at
        FROM network_session_logs l
        LEFT JOIN nas_devices d ON d.id = l.nas_device_id
        LEFT JOIN sites st      ON st.id = d.site_id
       WHERE l.subscriber_id IS NOT NULL
       ORDER BY l.subscriber_id, l.started_at DESC
    `;

    const passwordChanges = await tx.$queryRaw<
      Array<{ entity_id: string; changed_at: Date }>
    >`
      SELECT entity_id, MAX(created_at) AS changed_at
        FROM audit_logs
       WHERE action IN ('subscription.password_set', 'subscription.password_reset')
         AND entity_id IS NOT NULL
       GROUP BY entity_id
    `;

    const totalsBySubscription = new Map(
      sessionTotals.map((row) => [
        row.subscriber_id,
        {
          sessions: Number(row.sessions),
          bytesIn: row.bytes_in,
          bytesOut: row.bytes_out,
          lastLoginAt: row.last_login ?? null,
        },
      ]),
    );

    const lastSeenBySubscription = new Map(
      lastSeen.map((row) => [
        row.subscriber_id,
        {
          routerName: row.router_name,
          siteName: row.site_name,
          at: row.started_at,
        },
      ]),
    );

    const passwordChangedBySubscription = new Map(
      passwordChanges.map((row) => [row.entity_id, row.changed_at]),
    );

    return subscriptions.map((subscription) => {
      const projection = subscription.radiusProvision;
      const attributes = projection?.attributes;
      const projected =
        Array.isArray(attributes) && attributes.length > 0
          ? attributes
          : attributes && typeof attributes === "object"
            ? Object.keys(attributes as Record<string, unknown>)
            : [];

      const totals = totalsBySubscription.get(subscription.id);
      const seen = lastSeenBySubscription.get(subscription.id);

      return {
        id: subscription.id,
        username: subscription.radiusUsername,
        subscriberName: subscription.customer?.fullName ?? null,
        accountNumber: subscription.customer?.accountNumber ?? null,
        planId: subscription.plan.id,
        planName: subscription.plan.name,
        accessType: subscription.accessType,
        status: deriveAccountStatus({
          subscriptionStatus: subscription.status,
          hasProjection: Boolean(projection),
          projectionWithdrawn: Boolean(projection) && projected.length === 0,
          ended:
            subscription.endedAt !== null ||
            ["expired", "cancelled", "terminated", "ended"].includes(
              subscription.status,
            ),
        }),
        subscriptionStatus: subscription.status,
        hasPassword: Boolean(subscription.radiusPassword),
        passwordChangedAt:
          passwordChangedBySubscription.get(subscription.id) ?? null,
        lastLoginAt: totals?.lastLoginAt ?? null,
        sessions: totals?.sessions ?? 0,
        bytesIn: totals?.bytesIn ?? 0n,
        bytesOut: totals?.bytesOut ?? 0n,
        siteId: subscription.site?.id ?? null,
        siteName: subscription.site?.name ?? null,
        lastSeenRouter: seen?.routerName ?? null,
        lastSeenSite: seen?.siteName ?? null,
        lastSeenAt: seen?.at ?? null,
        createdAt: subscription.createdAt,
        provisionState: projection?.state ?? null,
      } satisfies AccessAccount;
    });
  });
}

/**
 * The choices the console's forms offer.
 *
 * Sites and plans come from the operator's own records, and the
 * subscribers come from the subscriptions that do not have an account yet
 * — because a subscriber can only be given one account, and offering the
 * ones that already have one would be offering a form that will fail.
 */
export async function loadAccountOptions(tenantId: string): Promise<{
  sites: Array<{ id: string; name: string }>;
  plans: Array<{ id: string; name: string }>;
  subscribers: Array<{
    id: string;
    name: string;
    accountNumber: string;
    username: string;
    hasAccount: boolean;
    accessType: string;
    planName: string;
  }>;
  routers: Array<{ id: string; name: string }>;
}> {
  return withTenant(tenantId, async (tx) => {
    const [sites, plans, subscriptions, routers] = await Promise.all([
      tx.site.findMany({
        where: { tenantId },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      tx.plan.findMany({
        where: { tenantId },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      tx.subscription.findMany({
        where: { tenantId },
        select: {
          id: true,
          radiusUsername: true,
          radiusPassword: true,
          accessType: true,
          customer: { select: { fullName: true, accountNumber: true } },
          plan: { select: { name: true } },
        },
        orderBy: { radiusUsername: "asc" },
      }),
      tx.nasDevice.findMany({
        where: { tenantId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
    ]);

    return {
      sites,
      plans,
      subscribers: subscriptions.map((subscription) => ({
        id: subscription.id,
        name: subscription.customer?.fullName ?? "Unassigned",
        accountNumber: subscription.customer?.accountNumber ?? "—",
        username: subscription.radiusUsername,
        hasAccount: Boolean(subscription.radiusPassword),
        accessType: subscription.accessType,
        planName: subscription.plan.name,
      })),
      routers,
    };
  });
}
