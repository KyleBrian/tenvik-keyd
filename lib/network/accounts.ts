/**
 * The access accounts on a router, and the ones the platform expects.
 *
 * A MikroTik holds two kinds of access account: hotspot users, for people
 * who buy a code and use the wifi for a while, and PPPoE secrets, for
 * people who have a fixed account. They are provisioned differently,
 * billed differently and fail differently, so they are kept apart here the
 * same way they are kept apart everywhere else.
 *
 * The important part is not the reading. It is the comparison.
 *
 * A router and the platform's database drift apart: somebody adds a user
 * in WinBox, somebody deletes a row in the office, a router is replaced and
 * never re-provisioned. Neither side is wrong and the operator has no way
 * to see it, because the database says one thing and the router says
 * another and nothing ever asks both.
 *
 * So the platform states what it expects on each router — every
 * subscription, the account it should have there, and the speed limits its
 * plan carries — and the operator is shown the difference:
 *
 *   expected and present   the account is on the router, nothing to do
 *   expected and missing   the subscriber is billed but cannot connect
 *   present and orphaned   somebody created it by hand, it is not billed
 *
 * Nothing is written until the operator says so. The comparison is a
 * report; creating the missing account is a separate, explicit act.
 */

import type { RouterOsClient, RouterOsReply } from "./routeros";

/** Which kind of account a row is. */
export type AccessKind = "hotspot" | "pppoe";

/** One account as the router reports it. */
export interface AccessAccount {
  /** The router's internal id. It changes when the router is rebuilt. */
  id: string;
  /** The login name, which is what the platform provisions by. */
  name: string;
  kind: AccessKind;
  profile: string | null;
  /** The rate limit, in the router's own units (bits per second). */
  limitUp: string | null;
  limitDown: string | null;
  disabled: boolean;
  comment: string | null;
  /** Whether there is a live session on this account right now. */
  active: boolean;
  uptime: string | null;
  bytesIn: string | null;
  bytesOut: string | null;
}

/** One account the platform expects to find on a router. */
export interface ExpectedAccount {
  /** The login name the platform provisions this subscriber under. */
  name: string;
  kind: AccessKind;
  subscriptionId: string;
  customerName: string;
  planName: string;
  /** The RouterOS profile that carries the plan's speed policy. */
  profile: string;
  /** The plan's limits, in kilobits per second. */
  downloadKbps: number;
  uploadKbps: number;
  status: string;
}

function text(row: RouterOsReply, key: string): string | null {
  const value = row[key];
  return value === undefined || value === "" ? null : value;
}

function isDisabled(row: RouterOsReply): boolean {
  const value = row["disabled"];
  return value === "yes" || value === "true";
}

/**
 * Turn a hotspot user row into an account.
 *
 * RouterOS reports the rate limits on the user as limit-up and limit-down,
 * and on a session as the same two names. They are read the same way here
 * so an operator sees one shape.
 */
function hotspotAccount(row: RouterOsReply, active: boolean): AccessAccount {
  return {
    id: row[".id"] ?? "",
    name: text(row, "name") ?? "",
    kind: "hotspot",
    profile: text(row, "profile"),
    limitUp: text(row, "limit-up"),
    limitDown: text(row, "limit-down"),
    disabled: isDisabled(row),
    comment: text(row, "comment"),
    active,
    uptime: text(row, "uptime"),
    bytesIn: text(row, "bytes-in"),
    bytesOut: text(row, "bytes-out"),
  };
}

/** Turn a PPPoE secret row into an account. */
function pppoeAccount(row: RouterOsReply, active: boolean): AccessAccount {
  return {
    id: row[".id"] ?? "",
    name: text(row, "name") ?? "",
    kind: "pppoe",
    profile: text(row, "profile"),
    limitUp: text(row, "limit-up"),
    limitDown: text(row, "limit-down"),
    disabled: isDisabled(row),
    comment: text(row, "comment"),
    active,
    uptime: text(row, "uptime"),
    bytesIn: text(row, "bytes-in"),
    bytesOut: text(row, "bytes-out"),
  };
}

/**
 * Read every access account on a router.
 *
 * Four commands: the hotspot users, the PPPoE secrets, and the two sets of
 * live sessions. The sessions are what tell an account that is merely
 * configured apart from one somebody is using right now, and the operator
 * needs that difference more than any other number on the page.
 *
 * A router that has no hotspot package answers with a trap. That is not a
 * failure of the whole read: a router with no hotspot users is a perfectly
 * ordinary router, and the PPPoE accounts are still worth having.
 */
export async function readAccessAccounts(
  client: RouterOsClient,
): Promise<{ accounts: AccessAccount[]; errors: string[] }> {
  const errors: string[] = [];

  const [hotspotUsers, pppSecrets, hotspotActive, pppActive] = await Promise.all([
    client.command(["/ip/hotspot/user/print"]).catch((err: unknown) => {
      errors.push(`hotspot users: ${err instanceof Error ? err.message : String(err)}`);
      return [] as RouterOsReply[];
    }),
    client.command(["/ppp/secret/print"]).catch((err: unknown) => {
      errors.push(`PPPoE secrets: ${err instanceof Error ? err.message : String(err)}`);
      return [] as RouterOsReply[];
    }),
    client.command(["/ip/hotspot/user/active/print"]).catch(() => [] as RouterOsReply[]),
    client.command(["/ppp/active/print"]).catch(() => [] as RouterOsReply[]),
  ]);

  const activeHotspot = new Set(
    hotspotActive.map((r) => text(r, "name")).filter((n): n is string => n !== null),
  );
  const activePpp = new Set(
    pppActive.map((r) => text(r, "name")).filter((n): n is string => n !== null),
  );

  const accounts: AccessAccount[] = [
    ...hotspotUsers.map((row) =>
      hotspotAccount(row, activeHotspot.has(text(row, "name") ?? "")),
    ),
    ...pppSecrets.map((row) =>
      pppoeAccount(row, activePpp.has(text(row, "name") ?? "")),
    ),
  ];

  return { accounts, errors };
}

/** What the comparison found. */
export interface AccountReconciliation {
  /** Accounts the platform expects on this router. */
  expectedCount: number;
  /** How many of them are actually there. */
  presentCount: number;
  /** Expected, and not on the router. The subscriber is billed and cannot connect. */
  missing: ExpectedAccount[];
  /** On the router, and not expected. Somebody made it by hand. */
  orphaned: AccessAccount[];
  /** Expected, and on the router, but switched off. */
  disabled: ExpectedAccount[];
}

/**
 * Compare what the platform expects against what the router has.
 *
 * An account the platform expects on a hotspot router is a hotspot account,
 * and on a PPPoE router a PPPoE account, so the two are compared
 * separately. An operator running both services off one router gets both
 * lists, and neither list is polluted by the other.
 */
export function reconcileAccounts(
  expected: ExpectedAccount[],
  actual: AccessAccount[],
): AccountReconciliation {
  const missing: ExpectedAccount[] = [];
  const disabled: ExpectedAccount[] = [];

  const actualByKind = new Map<AccessKind, Map<string, AccessAccount>>();
  for (const account of actual) {
    let byName = actualByKind.get(account.kind);
    if (!byName) {
      byName = new Map();
      actualByKind.set(account.kind, byName);
    }
    byName.set(account.name, account);
  }

  for (const want of expected) {
    const found = actualByKind.get(want.kind)?.get(want.name);
    if (!found) {
      missing.push(want);
    } else if (found.disabled) {
      disabled.push(want);
    }
  }

  const expectedNames = new Set(
    expected.map((e) => `${e.kind}:${e.name}`),
  );
  const orphaned = actual.filter(
    (a) => !expectedNames.has(`${a.kind}:${a.name}`),
  );

  return {
    expectedCount: expected.length,
    presentCount: expected.length - missing.length - disabled.length,
    missing,
    disabled,
    orphaned,
  };
}

/**
 * The RouterOS profile name for a plan's speed limits.
 *
 * The platform does not create router profiles on the operator's behalf:
 * a profile is a piece of the router's own configuration, and creating one
 * behind an operator's back is exactly the sort of write the scan was
 * built to avoid. Instead the plan's limits are pushed onto the account
 * itself, which RouterOS supports and which survives a profile being
 * renamed.
 */
export function limitForPlan(downloadKbps: number, uploadKbps: number): {
  limitUp: string;
  limitDown: string;
} {
  return {
    limitUp: String(Math.max(0, uploadKbps) * 1000),
    limitDown: String(Math.max(0, downloadKbps) * 1000),
  };
}
