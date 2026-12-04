/**
 * Explicitly opted-in FreeRADIUS provisioning acceptance test.
 *
 * This script mutates one dedicated test subscription and its RADIUS rows.
 * Use an isolated local/staging environment and set:
 *
 *   RADIUS_E2E_ENV=local|test|staging
 *   RADIUS_E2E_CONFIRM=I_UNDERSTAND_THIS_MUTATES_A_TEST_SUBSCRIBER
 *   RADIUS_E2E_TENANT_ID=<tenant UUID>
 *   RADIUS_E2E_SUBSCRIPTION_ID=<dedicated test subscription UUID>
 *
 * RADIUS_DB_URL / tenant-specific RADIUS settings must resolve to the
 * corresponding non-production FreeRADIUS database.
 */
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { withTenant } from "../lib/db";
import { encryptSecret, secretContext } from "../lib/crypto";
import { syncSubscriptionToRadius, resolveRadiusTarget } from "../lib/radius/sync";
import { loadEnv } from "./load-env.mjs";

loadEnv({ root: process.cwd() });

const app = new PrismaClient();
const confirmation = "I_UNDERSTAND_THIS_MUTATES_A_TEST_SUBSCRIBER";

type RadiusRow = {
  username: string;
  attribute: string;
  op: string;
  value: string;
};

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(name + " is required");
  return value;
}

function redactValue(attribute: string, value: string): string {
  if (/password|secret|token|key/i.test(attribute)) return "[redacted]";
  return value;
}

async function main() {
  const environment = requiredEnv("RADIUS_E2E_ENV").toLowerCase();
  if (!["local", "test", "staging"].includes(environment)) {
    throw new Error("RADIUS_E2E_ENV must be local, test or staging; production is refused");
  }
  if (requiredEnv("RADIUS_E2E_CONFIRM") !== confirmation) {
    throw new Error("Explicit mutation confirmation is required");
  }

  const tenantId = requiredEnv("RADIUS_E2E_TENANT_ID");
  const subscriptionId = requiredEnv("RADIUS_E2E_SUBSCRIPTION_ID");

  const tenant = await app.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw new Error("The configured RADIUS E2E tenant does not exist");

  const subscription = await withTenant(tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId },
      include: { plan: true },
    }),
  );
  if (!subscription) {
    throw new Error("The configured test subscription does not belong to the configured tenant");
  }
  if (subscription.status !== "active") {
    throw new Error("The dedicated test subscription must be active before the test starts");
  }
  if (!subscription.radiusPassword) {
    throw new Error("The dedicated test subscription must already have a RADIUS password so its original state can be restored");
  }

  const activeSessions = await withTenant(tenantId, (tx) =>
    tx.networkSessionLog.count({
      where: {
        tenantId,
        subscriberId: subscriptionId,
        endedAt: null,
      },
    }),
  );
  if (activeSessions > 0) {
    throw new Error("The test subscription has live sessions; refusing to mutate it");
  }

  const target = await resolveRadiusTarget(tenantId);
  if (!target.url) {
    throw new Error("No RADIUS database URL resolved for the configured test tenant");
  }

  // Use the resolved tenant target, not a global RADIUS_DB_URL that may point
  // at a different database for dedicated-RADIUS tenants.
  const radius = new PrismaClient({ datasourceUrl: target.url });
  const original = {
    radiusPassword: subscription.radiusPassword,
    status: subscription.status,
  };
  let mutated = false;
  const password = randomBytes(32).toString("base64url");
  const problems: string[] = [];

  try {
    await withTenant(tenantId, (tx) =>
      tx.subscription.update({
        where: { id: subscriptionId },
        data: {
          radiusPassword: encryptSecret(password, {
            context: secretContext(tenantId, "radius_password"),
          }),
        },
      }),
    );
    mutated = true;

    console.log("environment     : " + environment);
    console.log("tenant          : " + tenant.slug);
    console.log("radius database : resolved tenant target (credentials redacted)");
    console.log("shared database : " + target.shared);

    const sync = await syncSubscriptionToRadius(tenantId, subscriptionId);
    if (!sync.ok) throw new Error("RADIUS provisioning failed: " + sync.reason);
    console.log("radius username : " + sync.username);

    // Read only the selected test username. Never dump radcheck/radreply.
    const checks = await radius.$queryRawUnsafe<RadiusRow[]>(
      "SELECT username, attribute, op, value FROM radcheck WHERE username = $1",
      sync.username,
    );
    const replies = await radius.$queryRawUnsafe<RadiusRow[]>(
      "SELECT username, attribute, op, value FROM radreply WHERE username = $1",
      sync.username,
    );
    const groups = await radius.$queryRawUnsafe<{ username: string; groupname: string }[]>(
      "SELECT username, groupname FROM radusergroup WHERE username = $1",
      sync.username,
    );

    console.log("");
    console.log("radcheck:");
    for (const row of checks) {
      console.log("  " + row.attribute + " " + row.op + " " + redactValue(row.attribute, row.value));
    }
    console.log("radreply:");
    for (const row of replies) {
      console.log("  " + row.attribute + " " + row.op + " " + redactValue(row.attribute, row.value));
    }
    console.log("radusergroup:");
    for (const row of groups) console.log("  " + row.groupname);

    const passwordRow = checks.find((row) => row.attribute === "Cleartext-Password");
    if (!passwordRow) problems.push("no Cleartext-Password row in radcheck");
    else if (passwordRow.value !== password) {
      problems.push("the test password did not round-trip into radcheck");
    }
    if (passwordRow && passwordRow.op !== "=") {
      problems.push('the password operator is "' + passwordRow.op + '", not "="');
    }
    if (!replies.some((row) => row.attribute === "Mikrotik-Rate-Limit")) {
      problems.push("no Mikrotik-Rate-Limit reply attribute was provisioned");
    }
    if (replies.some((row) => row.attribute === "Cleartext-Password")) {
      problems.push("a password was incorrectly written to radreply");
    }
    if (groups.length === 0) problems.push("the subscriber is in no RADIUS group");
    for (const reply of replies) {
      if (checks.some((check) => check.attribute === reply.attribute)) {
        problems.push("reply attribute " + reply.attribute + " was also written to radcheck");
      }
    }

    // Repeating provisioning must not duplicate the test password row.
    await syncSubscriptionToRadius(tenantId, subscriptionId);
    const after = await radius.$queryRawUnsafe<{ count: bigint }[]>(
      "SELECT count(*) AS count FROM radcheck WHERE username = $1 AND attribute = 'Cleartext-Password'",
      sync.username,
    );
    if (Number(after[0]?.count ?? 0n) !== 1) {
      problems.push("repeated provisioning duplicated or removed the password row");
    }

    // A suspended subscriber must not retain a RADIUS password.
    await withTenant(tenantId, (tx) =>
      tx.subscription.update({
        where: { id: subscriptionId },
        data: { status: "suspended" },
      }),
    );
    const suspendSync = await syncSubscriptionToRadius(tenantId, subscriptionId);
    if (!suspendSync.ok) problems.push("suspending failed: " + suspendSync.reason);

    const afterSuspend = await radius.$queryRawUnsafe<{ username: string }[]>(
      "SELECT username FROM radcheck WHERE username = $1 AND attribute = 'Cleartext-Password'",
      sync.username,
    );
    if (afterSuspend.length > 0) problems.push("the password row remained after suspension");

    await syncSubscriptionToRadius(tenantId, subscriptionId);
    const afterReprovision = await radius.$queryRawUnsafe<{ count: bigint }[]>(
      "SELECT count(*) AS count FROM radcheck WHERE username = $1 AND attribute = 'Cleartext-Password'",
      sync.username,
    );
    if (Number(afterReprovision[0]?.count ?? 0n) > 0) {
      problems.push("re-provisioning restored a suspended subscriber's password");
    }

    if (problems.length > 0) {
      console.error("RADIUS E2E problems:");
      for (const problem of problems) console.error("  - " + problem);
      process.exitCode = 1;
    } else {
      console.log("");
      console.log("PASS — test subscriber provisioning, idempotency and suspension checks passed.");
    }
  } finally {
    if (mutated) {
      try {
        await withTenant(tenantId, (tx) =>
          tx.subscription.update({
            where: { id: subscriptionId },
            data: original,
          }),
        );
        const restored = await syncSubscriptionToRadius(tenantId, subscriptionId);
        if (!restored.ok) throw new Error(restored.reason || "RADIUS restore failed");
        console.log("Test subscription credentials and status restored.");
      } catch (error) {
        process.exitCode = 1;
        console.error(
          "CRITICAL: could not restore the original test subscription/RADIUS state:",
          error instanceof Error ? error.message : String(error),
        );
      }
    }
    await radius.$disconnect();
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  })
  .finally(async () => {
    await app.$disconnect();
  });
