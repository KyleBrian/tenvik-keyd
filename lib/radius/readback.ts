/**
 * Reading the subscriber back out of FreeRADIUS.
 *
 * WHY THIS EXISTS
 * ---------------
 * The platform writes a subscriber into FreeRADIUS: the password into
 * `radcheck`, the group into `radusergroup`, and the plan's attributes
 * into `radreply`. Then it never looks again.
 *
 * So the platform's idea of an account and FreeRADIUS's idea of an account
 * can drift apart, and nothing notices. The plan says 10 Mbps, the
 * subscriber's row says 2 Mbps, and the console shows 10 Mbps because the
 * console shows what the platform intended — not what the router will
 * actually give the customer.
 *
 * That is not a cosmetic gap. It is the difference between "the account is
 * provisioned" and "the account is provisioned CORRECTLY", and only one of
 * those is worth anything to a customer whose internet is slow.
 *
 * WHAT IS READ
 * ------------
 * The three tables the writer touches, and nothing else:
 *
 *   radcheck        the password row — does one exist?
 *   radusergroup    which group(s) the subscriber is in
 *   radreply        the attributes that will be sent back in an Access-Accept
 *
 * The comparison is against the SAME projection the writer used, so a
 * subscriber whose plan changed and who was never re-provisioned shows up
 * as a difference rather than as a green tick.
 *
 * WHAT IT DOES NOT DO
 * -------------------
 * It does not read the password. The row's existence is the answer that
 * matters — a subscriber with no password row cannot authenticate — and
 * the value itself is never returned to the console.
 */

import { PrismaClient } from "@prisma/client";
import { withTenant } from "@/lib/db";
import { projectPlanToAttributes, radiusGroupFor } from "@/lib/radius/provisioner";
import { radiusUsernameFor } from "@/lib/radius/username";
import { profileNameFor } from "@/lib/network/mikrotik-profiles";
import { resolveRadiusTarget, scopedGroupName } from "@/lib/radius/sync";

/** The attribute the password lives under in `radcheck`. */
const PASSWORD_ATTRIBUTE = "Cleartext-Password";

export interface RadiusAttributeValue {
  attribute: string;
  value: string;
}

export interface RadiusDifference {
  attribute: string;
  /** What the platform expects. Null when the attribute should not be there. */
  expected: string | null;
  /** What FreeRADIUS actually holds. Null when it is missing. */
  actual: string | null;
}

export interface RadiusAccountState {
  /** The username as FreeRADIUS knows it. */
  username: string;
  /** Does the password row exist? Without it, the subscriber cannot log in. */
  hasPassword: boolean;
  /** The groups the subscriber is in. More than one is a bug in its own right. */
  groups: string[];
  /** What FreeRADIUS actually holds. */
  actual: RadiusAttributeValue[];
  /** What the platform expects. */
  expected: RadiusAttributeValue[];
  /** Every difference between the two. */
  differences: RadiusDifference[];
  /** The verdict: does FreeRADIUS hold what the platform thinks it holds? */
  matches: boolean;
  /** The group the subscriber SHOULD be in. */
  expectedGroup: string | null;
  /** Whether the group is right. */
  groupMatches: boolean;
}

export interface RadiusReadBack {
  /** False when the account could not be read at all. */
  ok: boolean;
  /** Why it could not be read. */
  reason: string | null;
  state: RadiusAccountState | null;
}

/**
 * A client for the RADIUS database, cached by URL.
 *
 * The same cache the writer uses, so the platform does not open a new pool
 * every time it reads.
 */
function radiusClient(url: string): PrismaClient {
  const cache = globalThis as unknown as {
    __radiusReadBackClients?: Map<string, PrismaClient>;
  };
  if (!cache.__radiusReadBackClients) {
    cache.__radiusReadBackClients = new Map();
  }

  let client = cache.__radiusReadBackClients.get(url);
  if (!client) {
    client = new PrismaClient({
      datasourceUrl: url,
      log:
        process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    });
    cache.__radiusReadBackClients.set(url, client);
  }
  return client;
}

/**
 * Compare what the platform expects against what FreeRADIUS holds.
 *
 * A missing attribute and a changed attribute are both differences, and
 * they are reported the same way, because the fix is the same: write the
 * subscriber again.
 */
export function diffRadiusState(input: {
  expected: RadiusAttributeValue[];
  actual: RadiusAttributeValue[];
  expectedGroup: string | null;
  groups: string[];
}): {
  differences: RadiusDifference[];
  matches: boolean;
  groupMatches: boolean;
} {
  const actualByAttribute = new Map(
    input.actual.map((a) => [a.attribute, a.value]),
  );
  const expectedByAttribute = new Map(
    input.expected.map((a) => [a.attribute, a.value]),
  );

  const differences: RadiusDifference[] = [];

  for (const [attribute, value] of expectedByAttribute) {
    const actual = actualByAttribute.get(attribute);
    if (actual === undefined) {
      differences.push({ attribute, expected: value, actual: null });
    } else if (actual !== value) {
      differences.push({ attribute, expected: value, actual });
    }
  }

  // An attribute FreeRADIUS holds that the platform does not expect is
  // just as wrong as a missing one: it is a leftover from an old plan, and
  // it is applied to every session.
  for (const [attribute, value] of actualByAttribute) {
    if (!expectedByAttribute.has(attribute)) {
      differences.push({ attribute, expected: null, actual: value });
    }
  }

  const groupMatches =
    input.expectedGroup === null
      ? input.groups.length === 0
      : input.groups.length === 1 && input.groups[0] === input.expectedGroup;

  return {
    differences,
    matches: differences.length === 0 && groupMatches,
    groupMatches,
  };
}

/**
 * Read one subscriber back out of FreeRADIUS.
 */
export async function readBackSubscription(
  tenantId: string,
  subscriptionId: string,
): Promise<RadiusReadBack> {
  const target = await resolveRadiusTarget(tenantId);

  if (!target.url) {
    return {
      ok: false,
      reason:
        "No FreeRADIUS database is configured for this operator. Set one, " +
        "or set RADIUS_DB_URL for the deployment.",
      state: null,
    };
  }

  const subscription = await withTenant(tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId },
      include: { plan: true },
    }),
  );

  if (!subscription) {
    return {
      ok: false,
      reason: `Subscription ${subscriptionId} was not found for this operator.`,
      state: null,
    };
  }

  // The same derivation the writer uses, so the comparison is between two
  // things that were built the same way.
  const username = radiusUsernameFor(
    tenantId,
    subscription.radiusUsername,
    target.shared,
  );

  const expectedGroup = scopedGroupName(
    tenantId,
    radiusGroupFor(subscription.plan.radiusGroup, subscription.isTrial),
    target.shared,
  );

  const expected = projectPlanToAttributes(
    {
      downloadKbps: subscription.plan.downloadKbps,
      uploadKbps: subscription.plan.uploadKbps,
      dataCapBytes: subscription.plan.dataCapBytes,
      hotspotDataLimitBytes: subscription.plan.hotspotDataLimitBytes,
      accessType: subscription.accessType === "hotspot" ? "hotspot" : "pppoe",
      mikrotikProfile: profileNameFor(subscription.plan),
      maxDevices: subscription.plan.maxDevices,
    },
    subscription.plan.radiusVendor === "cisco"
      ? "cisco"
      : subscription.plan.radiusVendor === "wISPr"
        ? "wISPr"
        : "mikrotik",
  ).map((a) => ({ attribute: a.attribute, value: a.value }));

  const client = radiusClient(target.url);

  let passwordRows: { value: string }[];
  let groupRows: { groupname: string }[];
  let attributeRows: { attribute: string; value: string }[];

  try {
    [passwordRows, groupRows, attributeRows] = await Promise.all([
      client.$queryRaw<{ value: string }[]>`
        SELECT value FROM radcheck
         WHERE username = ${username} AND attribute = ${PASSWORD_ATTRIBUTE}
      `,
      client.$queryRaw<{ groupname: string }[]>`
        SELECT groupname FROM radusergroup WHERE username = ${username}
      `,
      client.$queryRaw<{ attribute: string; value: string }[]>`
        SELECT attribute, value FROM radreply
         WHERE username = ${username}
         ORDER BY attribute
      `,
    ]);
  } catch (error) {
    return {
      ok: false,
      reason:
        "The FreeRADIUS database could not be read: " +
        (error instanceof Error ? error.message : String(error)),
      state: null,
    };
  }

  const groups = groupRows.map((g) => g.groupname).sort();
  const actual = attributeRows.map((a) => ({
    attribute: a.attribute,
    value: a.value,
  }));

  const { differences, matches, groupMatches } = diffRadiusState({
    expected,
    actual,
    expectedGroup,
    groups,
  });

  return {
    ok: true,
    reason: null,
    state: {
      username,
      hasPassword: passwordRows.length > 0,
      groups,
      actual,
      expected,
      differences,
      matches,
      expectedGroup,
      groupMatches,
    },
  };
}
