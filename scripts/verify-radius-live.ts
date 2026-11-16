/**
 * Prove the RADIUS projection against a real FreeRADIUS database.
 *
 * WHY THIS EXISTS
 *
 * `verify-routeros-live.ts` proves the router end. This proves the other end:
 * that what the platform writes into FreeRADIUS is what a FreeRADIUS server
 * actually reads when a subscriber dials in.
 *
 * Those are different claims and both need evidence. A router wired to a
 * RADIUS database with no `nas` row is refused with "unknown client", and the
 * operator sees a dial-up that fails for a reason that is on no screen. A
 * `radcheck` row with the password under the wrong attribute authenticates
 * nobody. A subscriber with no `radusergroup` row authenticates and then gets
 * no speed limit — which looks like working until the first person downloads
 * a film.
 *
 * WHAT IT WRITES, AND WHERE
 *
 *   nas            the router, by address, with the shared secret FreeRADIUS
 *                  checks the Access-Request against
 *   radcheck       the subscriber's password
 *   radusergroup   which plan group they are in
 *   radgroupreply  the plan's reply attributes (rate limit, session limits)
 *
 * It runs against the database in RADIUS_DB_URL and removes what it wrote at
 * the end, so it can be run repeatedly against a shared lab database.
 *
 *   pnpm exec tsx scripts/verify-radius-live.ts
 *   pnpm exec tsx scripts/verify-radius-live.ts --keep
 */
import { PrismaClient } from "@prisma/client";
import { loadEnv } from "./load-env.mjs";
import { getPrisma } from "../lib/db";
import { syncNasDevice } from "../lib/radius/nas";
import { syncRadiusGroup, deleteRadiusGroup, groupNameFor } from "../lib/radius/groups";
import {
  PostgresRadiusSubscriberWriter,
  PASSWORD_ATTRIBUTE,
  type RadiusSubscriberRow,
} from "../lib/radius/radcheck";
import { projectPlanToAttributes, radiusGroupFor } from "../lib/radius/provisioner";

/** The shapes of the rows read straight out of the FreeRADIUS tables. */
interface NasRow { nasname: string; shortname: string | null; type: string | null; secret: string | null }
interface AttributeRow { attribute: string; op: string; value: string }
interface GroupRow { groupname: string }
interface CountRow { c: number }

loadEnv();

const KEEP = process.argv.includes("--keep");
const ROUTER_IP = "10.11.8.49";

let checks = 0;
let failures = 0;

function check(name: string, ok: boolean, detail = ""): void {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`  [${ok ? "PASS" : "FAIL"}] ${name}${detail ? ` — ${detail}` : ""}`);
}

function section(title: string): void {
  console.log(`\n=== ${title} ===`);
}

async function main(): Promise<void> {
  const radiusUrl = process.env.RADIUS_DB_URL ?? "";
  if (!radiusUrl) {
    console.error(
      "RADIUS_DB_URL is not set. The RADIUS projection needs a FreeRADIUS\n" +
        "database; without one the platform keeps subscriber records it cannot\n" +
        "authenticate anybody against.",
    );
    process.exitCode = 1;
    return;
  }

  const app = getPrisma();
  const radius = new PrismaClient({
    datasources: { db: { url: radiusUrl } },
  });

  const tenant = await app.tenant.findFirst({ select: { id: true, name: true } });
  if (!tenant) {
    console.error("No tenant in the platform database. Create an operator first.");
    await radius.$disconnect();
    await app.$disconnect();
    process.exitCode = 1;
    return;
  }

  console.log(`radius database : ${radiusUrl.replace(/:[^:@]*@/, ":****@")}`);
  console.log(`tenant          : ${tenant.name}`);
  console.log(`router          : ${ROUTER_IP}`);

  const planGroup = "tenvik-verify-plan";
  const groupName = groupNameFor(planGroup, tenant.id, false);
  const username = `tenvik-verify-${Date.now().toString(36).slice(-6)}`;

  try {
    // -----------------------------------------------------------------------
    section("1. the router is registered as a NAS");
    // -----------------------------------------------------------------------
    const nas = await syncNasDevice({
      tenantId: tenant.id,
      nasName: ROUTER_IP,
      shortName: "rb941-lab",
      vendor: "mikrotik",
      radiusUrl,
      shared: false,
    });
    const nasName = nas.nasName ?? ROUTER_IP;

    const nasRows = await radius.$queryRawUnsafe<NasRow[]>(
      `SELECT nasname, shortname, type, secret FROM nas WHERE nasname = $1`,
      nasName,
    );
    console.log(`  nasname=${nasName}`);
    check("a nas row exists for the router", nasRows.length === 1, `${nasRows.length} row(s)`);
    check(
      "the nas row carries a shared secret",
      Boolean(nasRows[0]?.secret && String(nasRows[0].secret).length >= 8),
      nasRows[0]?.secret ? `${String(nasRows[0].secret).length} chars` : "none",
    );
    /*
     * The nas type must be one FreeRADIUS recognises — NOT "mikrotik".
     *
     * FreeRADIUS's `nas_type` is an enum with a fixed vocabulary: other,
     * cisco, computone, livingston, max40xx, multitech, netserver, pathras,
     * patton, portslave, tc, usrhiper. MikroTik is not in it, because the
     * enum predates it. `vendorType()` therefore maps a MikroTik to "other"
     * deliberately, and that is correct: an unrecognised value is what gets
     * treated as "other" anyway, and writing one only moves the surprise.
     *
     * This check first asserted the type contained "mikrotik", which was the
     * verification being wrong rather than the platform. What actually has to
     * be true is that the value is in FreeRADIUS's vocabulary, so the server
     * does not reject or mis-handle the client entry. The MikroTik-ness that
     * matters is carried by the reply attribute — `Mikrotik-Rate-Limit` — and
     * that is asserted in section 2.
     */
    const FREERADIUS_NAS_TYPES = new Set([
      "other",
      "cisco",
      "computone",
      "livingston",
      "max40xx",
      "multitech",
      "netserver",
      "pathras",
      "patton",
      "portslave",
      "tc",
      "usrhiper",
      "bird",
    ]);
    check(
      "the nas type is one FreeRADIUS understands",
      FREERADIUS_NAS_TYPES.has(String(nasRows[0]?.type ?? "").toLowerCase()),
      String(nasRows[0]?.type ?? ""),
    );

    // -----------------------------------------------------------------------
    section("2. the plan becomes a RADIUS group");
    // -----------------------------------------------------------------------
    const plan = { downloadKbps: 5000, uploadKbps: 2500, vendor: "mikrotik" };
    const groupResult = await syncRadiusGroup({
      tenantId: tenant.id,
      planGroup,
      plan,
      radiusUrl,
      shared: false,
    });
    const groupReply = await radius.$queryRawUnsafe<AttributeRow[]>(
      `SELECT attribute, op, value FROM radgroupreply WHERE groupname = $1 ORDER BY attribute`,
      groupName,
    );
    console.log(`  group ${groupName} -> ${groupReply.length} reply attribute(s)`);
    for (const row of groupReply) {
      console.log(`      ${row.attribute} ${row.op} ${row.value}`);
    }
    check("the group exists", groupResult.groupName === groupName, groupName);
    check(
      "the group carries a rate limit",
      groupReply.some((r) => /rate-limit/i.test(String(r.attribute))),
      groupReply.map((r) => r.attribute).join(", ") || "none",
    );

    // -----------------------------------------------------------------------
    section("3. the subscriber becomes something FreeRADIUS can authenticate");
    // -----------------------------------------------------------------------
    const writer = new PostgresRadiusSubscriberWriter(radius);
    const attributes = projectPlanToAttributes(plan as never);
    const subscriber: RadiusSubscriberRow = {
      username,
      password: "verify-secret-1234",
      // Two arguments: (planGroup, isTrial). A subscription is not a trial
      // here, and the group name has to be the one syncRadiusGroup created,
      // or the subscriber lands in a group that does not exist and gets no
      // rate limit while still authenticating.
      groupName: radiusGroupFor(planGroup, false),
      attributes,
    };

    await writer.writeSubscriber(subscriber);

    const credential = await radius.$queryRawUnsafe<AttributeRow[]>(
      `SELECT attribute, op, value FROM radcheck WHERE username = $1`,
      username,
    );
    console.log(
      `  radcheck: ${
        credential.map((r) => `${r.attribute} ${r.op} ${r.value}`).join("; ") || "(nothing)"
      }`,
    );
    check(
      "radcheck holds the password under the attribute FreeRADIUS reads",
      credential.some(
        (r) => r.attribute === PASSWORD_ATTRIBUTE && r.value === "verify-secret-1234",
      ),
      PASSWORD_ATTRIBUTE,
    );

    const membership = await radius.$queryRawUnsafe<GroupRow[]>(
      `SELECT groupname FROM radusergroup WHERE username = $1`,
      username,
    );
    check(
      "the subscriber is in the plan group that was just created",
      membership.length === 1 && membership[0].groupname === groupName,
      membership.map((m) => m.groupname).join(", ") || "no group",
    );

    check(
      "the writer can see the subscriber it wrote",
      await writer.hasSubscriber(username),
    );

    // -----------------------------------------------------------------------
    section("4. suspending stops the login without losing the record");
    // -----------------------------------------------------------------------
    await writer.suspendSubscriber(username);
    const afterSuspend = await radius.$queryRawUnsafe<CountRow[]>(
      `SELECT count(*)::int AS c FROM radcheck WHERE username = $1 AND attribute = $2`,
      username,
      PASSWORD_ATTRIBUTE,
    );
    check(
      "suspending removes the password, so the next login is refused",
      afterSuspend[0].c === 0,
      `${afterSuspend[0].c} password row(s)`,
    );

    const stillGrouped = await radius.$queryRawUnsafe<CountRow[]>(
      `SELECT count(*)::int AS c FROM radusergroup WHERE username = $1`,
      username,
    );
    check("the subscriber row itself is still there", stillGrouped[0].c === 1);

    // -----------------------------------------------------------------------
    section("5. removing clears every table FreeRADIUS reads for that user");
    // -----------------------------------------------------------------------
    await writer.removeSubscriber(username);
    const leftovers = await radius.$queryRawUnsafe<Array<{ radcheck: number; radreply: number; radusergroup: number }>>(
      `SELECT
         (SELECT count(*)::int FROM radcheck WHERE username = $1) AS radcheck,
         (SELECT count(*)::int FROM radreply WHERE username = $1) AS radreply,
         (SELECT count(*)::int FROM radusergroup WHERE username = $1) AS radusergroup`,
      username,
    );
    check(
      "nothing is left behind",
      leftovers[0].radcheck === 0 &&
        leftovers[0].radreply === 0 &&
        leftovers[0].radusergroup === 0,
      JSON.stringify(leftovers[0]),
    );
  } catch (error) {
    failures += 1;
    console.error("\nScript crashed:", error instanceof Error ? error.message : error);
  } finally {
    if (!KEEP) {
      // Put the lab database back as it was found.
      await radius
        .$executeRawUnsafe(`DELETE FROM nas WHERE nasname = $1`, ROUTER_IP)
        .catch(() => undefined);
      await deleteRadiusGroup({
        tenantId: tenant.id,
        planGroup,
        radiusUrl,
        shared: false,
      }).catch(() => undefined);
    } else {
      console.log("\n--keep: the rows were left in place.");
    }

    const remaining = await radius.$queryRawUnsafe<Array<{ nas: number; radcheck: number; radusergroup: number }>>(
      `SELECT
         (SELECT count(*)::int FROM nas) AS nas,
         (SELECT count(*)::int FROM radcheck) AS radcheck,
         (SELECT count(*)::int FROM radusergroup) AS radusergroup`,
    );
    console.log(`\nfreeRADIUS now holds: ${JSON.stringify(remaining[0])}`);

    await radius.$disconnect();
    await app.$disconnect();

    console.log(`\n=== ${checks - failures}/${checks} checks passed ===`);
    if (failures > 0) process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("Script crashed:", error);
  process.exit(1);
});
