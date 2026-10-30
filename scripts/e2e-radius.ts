/**
 * End-to-end proof that a subscriber can actually authenticate.
 *
 * This runs against a real FreeRADIUS database — the stock schema, in
 * prisma/freeradius-schema.sql — because the whole point of the provisioner
 * is that a row lands in the right table with the right values. A fake
 * cannot tell you that the reply attributes went into radcheck instead of
 * radreply, which is the mistake that would make a router ignore the
 * subscriber's speed limit.
 *
 * Run it with:
 *   pnpm exec tsx scripts/e2e-radius.ts
 */
import { PrismaClient } from "@prisma/client";
import { withTenant } from "../lib/db";
import { encryptSecret, secretContext } from "../lib/crypto";
import { syncSubscriptionToRadius, resolveRadiusTarget } from "../lib/radius/sync";
import { loadEnv } from "./load-env.mjs";

loadEnv({ root: process.cwd() });

const app = new PrismaClient();
const radius = new PrismaClient({
  datasourceUrl: process.env.RADIUS_DB_URL!,
});

async function main() {
  const tenant = await app.tenant.findFirst({ where: { slug: "demo-isp" } });
  if (!tenant) throw new Error("no demo tenant — run the seed first");

  // The subscription read happens INSIDE the tenant context. Row-level
  // security is forced, so a read with no context set returns nothing at
  // all — and a script that quietly finds no subscription looks like a
  // provisioning failure rather than a broken read.
  const subscription = await withTenant(tenant.id, (tx) =>
    tx.subscription.findFirst({
      where: { tenantId: tenant.id },
      include: { plan: true },
    }),
  );
  if (!subscription) throw new Error("no subscription — run the seed first");

  // Give the subscriber a password, the way the platform stores one.
  const password = "correct-horse-battery";
  await withTenant(tenant.id, (tx) =>
    tx.subscription.update({
      where: { id: subscription.id },
      data: {
        radiusPassword: encryptSecret(password, {
          context: secretContext(tenant.id, "radius_password"),
        }),
      },
    }),
  );

  const target = await resolveRadiusTarget(tenant.id);
  console.log(`tenant          : ${tenant.slug}`);
  console.log(`radius database : ${target.url ? target.url.replace(/:[^:@]*@/, ":***@") : "(none)"}`);
  console.log(`shared database : ${target.shared}`);
  console.log("");

  // 1. Write the subscriber.
  const sync = await syncSubscriptionToRadius(tenant.id, subscription.id);
  console.log(`write ok        : ${sync.ok}`);
  console.log(`radius username : ${sync.username}`);
  if (!sync.ok) {
    console.log(`reason          : ${sync.reason}`);
    process.exitCode = 1;
    return;
  }

  // 2. Look at what actually landed.
  const checks = await radius.$queryRawUnsafe<
    { username: string; attribute: string; op: string; value: string }[]
  >("SELECT username, attribute, op, value FROM radcheck");
  const replies = await radius.$queryRawUnsafe<
    { username: string; attribute: string; op: string; value: string }[]
  >("SELECT username, attribute, op, value FROM radreply");
  const groups = await radius.$queryRawUnsafe<
    { username: string; groupname: string }[]
  >("SELECT username, groupname FROM radusergroup");

  console.log("");
  console.log("radcheck:");
  for (const c of checks) {
    console.log(`  ${c.username}  ${c.attribute} ${c.op} ${c.value}`);
  }
  console.log("radreply:");
  for (const r of replies) {
    console.log(`  ${r.username}  ${r.attribute} ${r.op} ${r.value}`);
  }
  console.log("radusergroup:");
  for (const g of groups) {
    console.log(`  ${g.username}  ->  ${g.groupname}`);
  }

  // 3. Assert the things that matter.
  const problems: string[] = [];

  const check = checks.find((c) => c.attribute === "Cleartext-Password");
  if (!check) problems.push("no Cleartext-Password row in radcheck");
  else if (check.value !== password) {
    problems.push(`the password stored is "${check.value}", not the one that was set`);
  }
  if (check && check.op !== "=") problems.push(`the password op is "${check.op}", not "="`);

  if (replies.length === 0) {
    problems.push("no reply attributes — the plan's speed limit was not applied");
  }
  for (const r of replies) {
    if (r.attribute !== "Mikrotik-Rate-Limit") {
      problems.push(`unexpected reply attribute "${r.attribute}"`);
    }
  }

  if (groups.length === 0) problems.push("the subscriber is in no group");

  // The reply attributes must NOT be in radcheck. That is the mistake this
  // whole module exists to avoid.
  for (const c of checks) {
    if (c.attribute !== "Cleartext-Password") {
      problems.push(`radcheck holds "${c.attribute}", which is a reply attribute`);
    }
  }

  // 4. Writing again must not duplicate anything.
  await syncSubscriptionToRadius(tenant.id, subscription.id);
  const after = await radius.$queryRawUnsafe<{ count: bigint }[]>(
    "SELECT count(*) AS count FROM radcheck WHERE username = $1",
    sync.username,
  );
  const afterCount = Number(after[0]?.count ?? 0n);
  if (afterCount !== 1) {
    problems.push(`writing twice left ${afterCount} password rows, expected 1`);
  }

  // 5. A SUSPENDED subscriber must not be able to authenticate, and a
  //    provisioning run must not quietly give them access back.
  await withTenant(tenant.id, (tx) =>
    tx.subscription.update({
      where: { id: subscription.id },
      data: { status: "suspended" },
    }),
  );

  const suspendSync = await syncSubscriptionToRadius(tenant.id, subscription.id);
  if (!suspendSync.ok) {
    problems.push(`suspending failed: ${suspendSync.reason}`);
  }

  const afterSuspend = await radius.$queryRawUnsafe<
    { username: string; attribute: string }[]
  >(
    "SELECT username, attribute FROM radcheck WHERE username = $1 AND attribute = 'Cleartext-Password'",
    sync.username,
  );
  if (afterSuspend.length > 0) {
    problems.push(
      "the password row is still in radcheck after a suspension — the subscriber can still log in",
    );
  }

  // And the writer must not put it back.
  await syncSubscriptionToRadius(tenant.id, subscription.id);
  const afterReprovision = await radius.$queryRawUnsafe<{ count: bigint }[]>(
    "SELECT count(*) AS count FROM radcheck WHERE username = $1 AND attribute = 'Cleartext-Password'",
    sync.username,
  );
  if (Number(afterReprovision[0]?.count ?? 0n) > 0) {
    problems.push(
      "provisioning a suspended subscriber put the password row back — the suspension was undone",
    );
  }

  // Put the demo subscriber back in service.
  await withTenant(tenant.id, (tx) =>
    tx.subscription.update({
      where: { id: subscription.id },
      data: { status: "active" },
    }),
  );
  await syncSubscriptionToRadius(tenant.id, subscription.id);

  console.log("");
  if (problems.length > 0) {
    console.log("PROBLEMS:");
    for (const p of problems) console.log(`  - ${p}`);
    process.exitCode = 1;
    return;
  }

  console.log("PASS — the subscriber is in FreeRADIUS, with the password and the");
  console.log("plan's reply attributes in the right tables, writing twice did");
  console.log("not duplicate anything, and a suspended subscriber cannot log in");
  console.log("and cannot be quietly re-provisioned.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await app.$disconnect();
    await radius.$disconnect();
  });
