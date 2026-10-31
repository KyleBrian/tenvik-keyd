/**
 * RADIUS groups.
 *
 * THE PROBLEM THIS SOLVES
 *
 * `Plan.radiusGroup` says "plan-5m". The platform writes subscribers into
 * FreeRADIUS's `radusergroup` table with that group name — and no
 * `radgroup` row was ever created. So the group was a string in a table
 * and nothing more. FreeRADIUS looked it up, found nothing, and carried
 * on.
 *
 * It worked anyway, and that is why nobody noticed: the platform ALSO
 * wrote the plan's attributes into a per-user `radreply` row, so the
 * subscriber got the right speed from the per-user row and never needed
 * the group to exist.
 *
 * WHICH IS BETTER
 *
 * The group. It is the standard FreeRADIUS model, and it means an
 * operator can set a plan's speed in ONE place and have every subscriber
 * on that plan inherit it. The per-user row means changing a plan's speed
 * is a write per subscriber — a thousand subscribers on a plan is a
 * thousand writes, and until every one of them has happened the network
 * is running at two different speeds for the same package.
 *
 * So the group is created, and the per-user rows are still written.
 *
 * WHY THE PER-USER ROWS ARE STILL WRITTEN
 *
 * Because the subscribers who are online right now depend on them.
 *
 * A deployment that upgrades has live subscribers whose per-user rows
 * already exist and are correct. Removing the per-user write would leave
 * those subscribers without a speed until their next provisioning event —
 * which might be a plan change, or might be never. Their sessions would
 * keep running at the old speed, or at the router's full speed.
 *
 * So the group is added and the per-user write stays. The two produce the
 * same values, so they cannot disagree about what a subscriber's speed
 * is. The group is what makes a plan change cheap; the per-user row is
 * what makes an upgrade safe.
 *
 * A future version can drop the per-user write once every deployment has
 * had its subscribers re-provisioned. That is a deliberate migration, not
 * something to do in the same release that adds the group.
 *
 * THE NAMESPACING
 *
 * On a shared FreeRADIUS, two operators can both have a plan called
 * "plan-5m". Without scoping, one operator's group attributes would
 * overwrite the other's, and the wrong subscribers would get the wrong
 * speed — silently, and in a way that looks like a plan change the
 * operator did not make.
 *
 * So the group name is scoped the same way the username is, by the same
 * prefix function, from the same module.
 */

import { PrismaClient } from "@prisma/client";
import { tenantPrefix } from "@/lib/radius/username";
import {
  projectPlanToAttributes,
  type RadiusAttribute,
  type RadiusVendor,
} from "@/lib/radius/provisioner";

/**
 * The group name, scoped for a shared FreeRADIUS.
 */
export function groupNameFor(
  planGroup: string,
  tenantId: string,
  shared: boolean,
): string {
  const trimmed = planGroup.trim();
  if (!shared) return trimmed;
  return `${tenantPrefix(tenantId)}.${trimmed}`;
}

/**
 * The FreeRADIUS client for a URL.
 *
 * Cached per URL, for the same reason the subscriber writer's is.
 */
function radiusClient(url: string): PrismaClient {
  const cache = globalThis as unknown as {
    __radiusGroupClients?: Map<string, PrismaClient>;
  };
  if (!cache.__radiusGroupClients) cache.__radiusGroupClients = new Map();

  let client = cache.__radiusGroupClients.get(url);
  if (!client) {
    client = new PrismaClient({
      datasourceUrl: url,
      log:
        process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    });
    cache.__radiusGroupClients.set(url, client);
  }
  return client;
}

/**
 * The attributes a plan's group carries.
 *
 * Derived from the plan, through the same projection the per-user rows
 * use. So the group and the per-user row carry the same values, and there
 * is no way for them to disagree.
 */
export function groupAttributesFor(plan: {
  downloadKbps: number;
  uploadKbps: number;
  vendor?: string | null;
}): RadiusAttribute[] {
  return projectPlanToAttributes(
    {
      downloadKbps: plan.downloadKbps,
      uploadKbps: plan.uploadKbps,
    },
    normaliseVendor(plan.vendor),
  );
}

/**
 * The plan's vendor, in the projection's vocabulary.
 */
function normaliseVendor(vendor: string | null | undefined): RadiusVendor {
  const value = (vendor ?? "").trim().toLowerCase();
  if (value === "wispr") return "wISPr";
  if (value === "cisco") return "cisco";
  return "mikrotik";
}

/**
 * The outcome of a group sync.
 */
export interface GroupSyncResult {
  ok: boolean;
  groupName: string | null;
  reason: string | null;
  created: boolean;
  attributes: number;
}

/**
 * Create or update a group and its reply attributes.
 *
 * The group's attributes are replaced wholesale, because they are fully
 * derived from the plan: a plan change must not leave the old rate limit
 * behind on the group.
 *
 * It happens in one transaction. The attributes are removed before the
 * new ones are written, and a crash in between would leave the group with
 * NO rate limit — which, for a group every subscriber on that plan
 * inherits, means the whole plan runs unshaped until the next write. The
 * statements are cheap and the transaction is short.
 */
export async function syncRadiusGroup(params: {
  tenantId: string;
  /** The plan's group name, e.g. "plan-5m". */
  planGroup: string;
  /** The plan's speeds. */
  plan: {
    downloadKbps: number;
    uploadKbps: number;
    vendor?: string | null;
  };
  radiusUrl: string;
  shared: boolean;
}): Promise<GroupSyncResult> {
  const groupName = groupNameFor(
    params.planGroup,
    params.tenantId,
    params.shared,
  );
  const attributes = groupAttributesFor(params.plan);
  const client = radiusClient(params.radiusUrl);

  try {
    await client.$transaction(async (tx) => {
      const updated = await tx.$executeRaw`
        UPDATE radgroup SET priority = 0, default_flag = false
         WHERE groupname = ${groupName}
      `;

      const created = updated === 0;

      if (created) {
        await tx.$executeRaw`
          INSERT INTO radgroup (groupname, priority, default_flag)
          VALUES (${groupName}, 0, false)
        `;
      }

      // Replace the group's attributes wholesale.
      await tx.$executeRaw`
        DELETE FROM radgroupreply WHERE groupname = ${groupName}
      `;

      for (const attribute of attributes) {
        await tx.$executeRaw`
          INSERT INTO radgroupreply (groupname, attribute, op, value)
          VALUES (${groupName}, ${attribute.attribute}, '=', ${attribute.value})
        `;
      }
    });
  } catch (error) {
    return {
      ok: false,
      groupName,
      created: false,
      attributes: attributes.length,
      reason:
        error instanceof Error
          ? `Could not write the RADIUS group: ${error.message}`
          : "Could not write the RADIUS group",
    };
  }

  return {
    ok: true,
    groupName,
    created: true,
    attributes: attributes.length,
    reason: null,
  };
}

/**
 * Remove a group and its attributes.
 *
 * The attributes go first. A group left behind with no attributes is
 * harmless; attributes left behind with no group are orphans that will
 * confuse whoever reads the database next.
 */
export async function deleteRadiusGroup(params: {
  tenantId: string;
  planGroup: string;
  radiusUrl: string;
  shared: boolean;
}): Promise<{ ok: boolean; reason: string | null }> {
  const groupName = groupNameFor(
    params.planGroup,
    params.tenantId,
    params.shared,
  );
  const client = radiusClient(params.radiusUrl);

  try {
    await client.$transaction(async (tx) => {
      await tx.$executeRaw`
        DELETE FROM radgroupreply WHERE groupname = ${groupName}
      `;
      await tx.$executeRaw`DELETE FROM radgroup WHERE groupname = ${groupName}`;
    });
    return { ok: true, reason: null };
  } catch (error) {
    return {
      ok: false,
      reason:
        error instanceof Error
          ? `Could not remove the RADIUS group: ${error.message}`
          : "Could not remove the RADIUS group",
    };
  }
}

/**
 * A group as FreeRADIUS holds it.
 */
export interface RadiusGroupSummary {
  groupName: string;
  attributes: Array<{ attribute: string; value: string }>;
  memberCount: number;
}

/**
 * The groups for a tenant, with their attributes and their member counts.
 *
 * On a shared FreeRADIUS the listing is filtered to this tenant's
 * prefix, so one operator's console does not list another operator's
 * groups — or, worse, show this operator's subscribers inside somebody
 * else's group.
 */
export async function listRadiusGroups(params: {
  tenantId: string;
  radiusUrl: string;
  shared: boolean;
}): Promise<RadiusGroupSummary[]> {
  const client = radiusClient(params.radiusUrl);

  try {
    const groups = params.shared
      ? await client.$queryRaw<Array<{ groupname: string }>>`
          SELECT groupname FROM radgroup
           WHERE groupname LIKE ${`${tenantPrefix(params.tenantId)}.%`}
           ORDER BY groupname
        `
      : await client.$queryRaw<Array<{ groupname: string }>>`
          SELECT groupname FROM radgroup ORDER BY groupname
        `;

    const out: RadiusGroupSummary[] = [];

    for (const group of groups) {
      const attributes = await client.$queryRaw<
        Array<{ attribute: string; value: string }>
      >`
        SELECT attribute, value FROM radgroupreply
         WHERE groupname = ${group.groupname}
         ORDER BY attribute
      `;

      const members = await client.$queryRaw<{ count: bigint }[]>`
        SELECT count(*) AS count FROM radusergroup WHERE groupname = ${group.groupname}
      `;

      out.push({
        groupName: group.groupname,
        attributes,
        memberCount: Number(members[0]?.count ?? 0n),
      });
    }

    return out;
  } catch {
    // A FreeRADIUS that cannot be read is reported as an empty list. The
    // deployment's health page carries the reason.
    return [];
  }
}
