#!/usr/bin/env node
/**
 * Prove that tenant isolation is actually switched on in the database.
 *
 * The application enforces tenant scope in two places: a WHERE clause in the
 * code, and a row-level security policy in PostgreSQL that refuses the row if
 * the clause is missing. The second one is the one that matters, and it is
 * the one that is easiest to lose, because it lives in a SQL file that
 * somebody has to remember to run.
 *
 * So it is checked instead of remembered.
 *
 * This script reads the Prisma schema, finds every model that carries a
 * tenant, and then asks the database three questions about each one:
 *
 *   1. does the table exist?
 *   2. is row-level security enabled on it?
 *   3. is there a policy on it?
 *
 * A "no" to 2 or 3 is a cross-tenant read waiting to happen, and the script
 * exits non-zero so a release gate can fail on it.
 *
 * Usage:  node scripts/verify-rls.mjs
 */

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { loadEnv, databaseUrl } from "./load-env.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const schemaPath = join(root, "prisma", "schema.prisma");

// Next.js loads .env; this script does not run inside Next.js.
loadEnv({ root });

if (!databaseUrl()) {
  console.error(
    "No database connection string is set — POSTGRES_PRISMA_URL, or DATABASE_URL.",
  );
  process.exit(1);
}

/**
 * Every model in the schema that carries a tenant.
 *
 * The tenant column is mapped to tenant_id in the database, and the
 * row-level security policies bind to that column, so the mapped name is
 * what the check has to look for.
 *
 * The table name is the model's @@map, not the model name: the Prisma model
 * is `StaffUser` and the table is `staff_users`, and the policies were
 * written against the table.
 */
function tenantScopedModels(source) {
  const models = [];
  const blocks = source.split(/^model\s+/m).slice(1);

  for (const block of blocks) {
    const name = block.match(/^(\w+)\s*\{/)?.[1];
    if (!name) continue;
    if (!/@map\("tenant_id"\)/.test(block)) continue;

    const table = block.match(/@@map\("([^"]+)"\)/)?.[1];
    models.push({ model: name, table: table ?? name });
  }

  return models;
}

/**
 * Tables that carry no tenant but still need a policy of their own.
 *
 * The platform-level tables are here for the same reason journal_lines
 * is: they have no tenant_id to bind a policy to, so they are protected
 * by a policy of their own — and a policy of their own is exactly what
 * can be forgotten.
 */
const EXTRA_POLICY_TABLES = [
  "journal_lines",
  // A token that acts on a person. Forced, and scoped by the hash being
  // presented (app.token_hash) or the identity being acted for
  // (app.identity_id).
  "identity_tokens",
  // The person. Platform-level: read before the identity is known, so it
  // is enabled but not forced.
  "identities",
  // Tenvik-owned catalogue: globally readable active versions, not tenant data.
  "platform_plan_versions",
];

/**
 * The tables the database does NOT filter, and why.
 *
 * PostgreSQL does not apply a table's policies to the role that owns it,
 * so migration 0010 turns on FORCE ROW LEVEL SECURITY to make them apply
 * to the application role as well.
 *
 * These tables have narrowly documented reasons not to force RLS:
 *
 *   sessions              looked up by token, before the tenant is known
 *   identities            the person: looked up by email at sign-in,
 *                         before anybody knows who they are
 *   payment_intents       the M-Pesa callback carries a merchant reference
 *   payment_events        the same callback
 *   job_queue             the job runner claims work for every operator
 *   tenant_memberships    organisation selection happens before tenant context
 *   site_collectors       looked up by collector token before tenant context
 *   api_keys              looked up by bearer-token hash before tenant context
 *   platform_admins       trusted runtime owner checks the allow-list before
 *                         switching to platform_audit_reader
 *
 * These tables keep RLS enabled with their documented policy or privilege
 * boundary. That residual risk is written down rather than hidden.
 */
const NOT_FORCED_TABLES = new Set([
  "sessions",
  // The credential lives on the identity, and the sign-in form
  // identifies the person by their address. The row has to be readable
  // before the platform knows who they are, because the credential is
  // verified AFTER the row is found — a hash that cannot be read
  // cannot be checked.
  //
  // It holds one row per person: an address, a name, a phone and a
  // password hash. It holds no subscriber, no invoice, no router and no
  // ledger entry.
  "identities",
  "payment_intents",
  "payment_events",
  "job_queue",
  // Memberships are read before the tenant is known, because CHOOSING
  // the organisation is the act of determining the tenant. The application
  // filters by identityId before using these rows.
  "tenant_memberships",
  // A collector presents a token, and the platform has to find out which
  // collector it belongs to before it knows which tenant the request is
  // for. The tenant is a property of the row being looked up, so looking
  // the row up by tenant is circular — exactly as it is for a staff
  // session and a password-reset token, which are exempt for the same
  // reason.
  "site_collectors",
  // An API key is looked up by the hash of the bearer token, before the
  // tenant is known — the tenant is a property of the row being looked up,
  // so a policy requiring app.tenant_id can never be satisfied by that
  // query. Found the first time a key was actually verified: every valid
  // key was rejected as unrecognised. Same circularity as sessions.
  "api_keys",
  // The allow-list is read only by the trusted runtime principal before it
  // switches into platform_audit_reader. app_user has no table privileges.
  "platform_admins",
]);

async function main() {
  const source = readFileSync(schemaPath, "utf8");
  const scoped = tenantScopedModels(source);
  const expected = [
    ...scoped.map((entry) => entry.table),
    ...EXTRA_POLICY_TABLES,
  ];

  const prisma = new PrismaClient();
  const problems = [];

  try {
    const rows = await prisma.$queryRaw`
      SELECT
        c.relname AS table_name,
        c.relrowsecurity AS rls_enabled,
        c.relforcerowsecurity AS rls_forced,
        (
          SELECT count(*)::int
          FROM pg_policies p
          WHERE p.schemaname = c.relnamespace::regnamespace::text
            AND p.tablename = c.relname
        ) AS policy_count
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
    `;

    const byName = new Map(rows.map((row) => [row.table_name, row]));

    console.log(
      `Checking ${expected.length} tenant-scoped table(s) in the database.\n`,
    );

    for (const table of expected) {
      const row = byName.get(table);

      if (!row) {
        problems.push(`${table}: the table does not exist.`);
        console.log(`  MISSING   ${table}`);
        continue;
      }

      if (!row.rls_enabled) {
        problems.push(
          `${table}: row-level security is NOT enabled. A query that forgets its tenant filter will read another operator's rows.`,
        );
        console.log(`  NO RLS    ${table}`);
        continue;
      }

      // Enabled is not enough. PostgreSQL does not apply a table's
      // policies to the role that owns the table, and the application role
      // owns every one of these tables — it creates them, it migrates
      // them, it seeds them. So without FORCE, every policy on every table
      // was skipped for the only role that ever connected, and the
      // isolation the gate reported was not running at all.
      if (!row.rls_forced && !NOT_FORCED_TABLES.has(table)) {
        problems.push(
          `${table}: row-level security is enabled but NOT forced. The application role owns this table, and an owner is not subject to its policies — so the isolation is not actually in force.`,
        );
        console.log(`  NOT FORCED ${table}`);
        continue;
      }

      if (Number(row.policy_count) === 0) {
        problems.push(
          `${table}: row-level security is enabled but there is no policy on it, so every row is invisible.`,
        );
        console.log(`  NO POLICY ${table}`);
        continue;
      }

      console.log(`  ok        ${table}`);
    }

    // -------------------------------------------------------------------------
    // The platform-level policies.
    // -------------------------------------------------------------------------
    //
    // These are the policies that decide what a session with no
    // organisation may read. A tenant-less session can list its own
    // memberships, create an organisation and accept an invitation — and
    // nothing else.
    //
    // The check is that the policies are there AND that they are scoped
    // to a context setting, rather than "USING (true)".

    const platformPolicies = await prisma.$queryRaw`
      SELECT tablename, policyname, cmd, qual, with_check, roles
        FROM pg_policies
       WHERE schemaname = 'public'
         AND tablename IN ('identity_tokens', 'invitations', 'identities', 'tenant_memberships', 'platform_admins', 'audit_logs', 'login_attempts', 'staff_users', 'sessions', 'network_connectors')
    `;

    const byTable = new Map();
    for (const policy of platformPolicies) {
      const list = byTable.get(policy.tablename) ?? [];
      list.push(policy);
      byTable.set(policy.tablename, list);
    }

    const expectContext = [
      { table: "identity_tokens", setting: "app.token_hash" },
      { table: "network_connectors", setting: "app.token_hash" },
      { table: "network_connectors", setting: "app.tenant_id" },
      { table: "identity_tokens", setting: "app.identity_id" },
      { table: "invitations", setting: "app.invite_token" },
      { table: "invitations", setting: "app.tenant_id" },
    ];

    for (const { table, setting } of expectContext) {
      const policies = byTable.get(table) ?? [];
      const scoped = policies.some((policy) =>
        String(policy.qual ?? "").includes(setting) ||
        String(policy.with_check ?? "").includes(setting),
      );

      if (!scoped) {
        problems.push(
          `${table}: no policy on it is scoped by ${setting}, so the table is readable without a context.`,
        );
        console.log(`  UNSCOPED  ${table} (${setting})`);
        continue;
      }

      console.log(`  scoped    ${table} (${setting})`);
    }

    // Null-tenant records are readable only under the dedicated, non-login
    // role. app_user policies must remain tenant-only.
    const platformAuditRole = await prisma.$queryRaw`
      SELECT
        EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'platform_audit_reader') AS role_exists,
        (SELECT NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolinherit AND NOT rolbypassrls FROM pg_roles WHERE rolname = 'platform_audit_reader') AS platform_role_hardened,
        EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'login_attempt_retention') AS retention_role_exists,
        (SELECT NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolinherit AND NOT rolbypassrls FROM pg_roles WHERE rolname = 'login_attempt_retention') AS retention_role_hardened,
        pg_has_role(session_user, 'platform_audit_reader', 'MEMBER') AS connection_can_set_role,
        pg_has_role(session_user, 'app_user', 'MEMBER') AS connection_can_set_app_role,
        pg_has_role(session_user, 'login_attempt_retention', 'MEMBER') AS connection_can_set_retention_role,
        pg_has_role('app_user', 'platform_audit_reader', 'MEMBER') AS app_can_set_platform_role,
        pg_has_role('app_user', 'login_attempt_retention', 'MEMBER') AS app_can_set_retention_role,
        has_table_privilege('login_attempt_retention', 'public.login_attempts', 'DELETE') AS retention_can_delete,
        has_column_privilege('login_attempt_retention', 'public.login_attempts', 'created_at', 'SELECT') AS retention_can_read_expiry,
        has_table_privilege('app_user', 'public.platform_admins', 'SELECT') AS app_can_read_allowlist,
        (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.platform_admins'::regclass) AS allowlist_rls_enabled,
        (SELECT relforcerowsecurity FROM pg_class WHERE oid = 'public.platform_admins'::regclass) AS allowlist_rls_forced
    `;
    if (!platformAuditRole[0]?.role_exists || !platformAuditRole[0]?.platform_role_hardened || !platformAuditRole[0]?.connection_can_set_role) {
      problems.push("platform_audit_reader: role is missing or the runtime database login cannot enter it.");
      console.log("  NO ROLE   platform_audit_reader");
    } else {
      console.log("  role      platform_audit_reader (restricted connection membership)");
    }
    if (!platformAuditRole[0]?.connection_can_set_app_role) {
      problems.push("app_user: runtime database login cannot enter the restricted tenant role.");
      console.log("  NO ROLE   app_user (runtime membership)");
    }
    if (platformAuditRole[0]?.app_can_set_platform_role) {
      problems.push("platform_audit_reader: app_user must not be able to assume the platform reader role.");
      console.log("  EXPOSED   app_user can SET ROLE platform_audit_reader");
    }
    if (
      !platformAuditRole[0]?.retention_role_exists ||
      !platformAuditRole[0]?.retention_role_hardened ||
      !platformAuditRole[0]?.connection_can_set_retention_role ||
      !platformAuditRole[0]?.retention_can_delete ||
      !platformAuditRole[0]?.retention_can_read_expiry ||
      platformAuditRole[0]?.app_can_set_retention_role
    ) {
      problems.push("login_attempt_retention: the bounded retention role or its restricted privileges are missing.");
      console.log("  BAD ROLE  login_attempt_retention");
    } else {
      console.log("  role      login_attempt_retention (expired rows only)");
    }
    if (!platformAuditRole[0]?.allowlist_rls_enabled || platformAuditRole[0]?.allowlist_rls_forced) {
      problems.push("platform_admins: allow-list must have RLS enabled but not forced so only its trusted owner can check it.");
      console.log("  BAD RLS   platform_admins allow-list");
    }
    if (platformAuditRole[0]?.app_can_read_allowlist) {
      problems.push("platform_admins: app_user must not read or enumerate the platform-admin allow-list.");
      console.log("  EXPOSED   platform_admins (app_user SELECT)");
    }

    const cleanupPolicies = [
      { table: "audit_logs", name: "audit_logs_anonymise_self", context: "app.identity_id" },
      { table: "login_attempts", name: "login_attempts_anonymise_self", context: "app.identity_id" },
      { table: "invitations", name: "invitations_anonymise_self", context: "app.identity_id" },
    ];
    for (const expected of cleanupPolicies) {
      const present = (byTable.get(expected.table) ?? []).some((policy) =>
        policy.policyname === expected.name &&
        String(policy.cmd ?? "").toUpperCase() === "UPDATE" &&
        String(policy.roles ?? "").includes("app_user") &&
        String(policy.qual ?? "").includes(expected.context) &&
        String(policy.with_check ?? "").length > 0,
      );
      if (!present) {
        problems.push(expected.table + ": identity-scoped update-only cleanup policy is missing.");
        console.log("  NO CLEANUP " + expected.table);
      }
    }
    const removedSelfReadPolicies = [
      { table: "audit_logs", name: "audit_logs_read_self" },
      { table: "login_attempts", name: "login_attempts_read_self" },
      { table: "invitations", name: "invitations_read_self" },
    ];
    for (const expected of removedSelfReadPolicies) {
      const remains = (byTable.get(expected.table) ?? []).some((policy) =>
        policy.policyname === expected.name &&
        String(policy.cmd ?? "").toUpperCase() === "SELECT" &&
        String(policy.roles ?? "").includes("app_user"),
      );
      if (remains) {
        problems.push(expected.table + ": obsolete identity-GUC self-read policy remains for app_user.");
        console.log("  EXPOSED   " + expected.name);
      }
    }

    const nativeSessionRead = (byTable.get("sessions") ?? []).some((policy) =>
      policy.policyname === "sessions_read_identity" &&
      String(policy.cmd ?? "").toUpperCase() === "SELECT" &&
      String(policy.roles ?? "").includes("app_user") &&
      String(policy.qual ?? "").includes("app.identity_id") &&
      String(policy.qual ?? "").includes("tenant_id IS NULL"),
    );
    const nativeSessionInsert = (byTable.get("sessions") ?? []).some((policy) =>
      policy.policyname === "sessions_insert_identity" &&
      String(policy.cmd ?? "").toUpperCase() === "INSERT" &&
      String(policy.roles ?? "").includes("app_user") &&
      String(policy.with_check ?? "").includes("app.identity_id") &&
      String(policy.with_check ?? "").includes("app.token_hash") &&
      String(policy.with_check ?? "").includes("identity_tokens") &&
      String(policy.with_check ?? "").includes("native_handoff") &&
      String(policy.with_check ?? "").includes("tenant_id IS NULL"),
    );
    if (!nativeSessionRead || !nativeSessionInsert) {
      problems.push("sessions: identity-scoped tenant-less native session read/insert policies are missing.");
      console.log("  NO SESSION sessions_read_identity / sessions_insert_identity");
    }

    const retentionPolicies = byTable.get("login_attempts") ?? [];
    const retentionRead = retentionPolicies.some((policy) =>
      String(policy.cmd ?? "").toUpperCase() === "SELECT" &&
      String(policy.roles ?? "").includes("login_attempt_retention") &&
      String(policy.qual ?? "").includes("90 days"),
    );
    const retentionDelete = retentionPolicies.some((policy) =>
      String(policy.cmd ?? "").toUpperCase() === "DELETE" &&
      String(policy.roles ?? "").includes("login_attempt_retention") &&
      String(policy.qual ?? "").includes("90 days"),
    );
    if (!retentionRead || !retentionDelete) {
      problems.push("login_attempts: expired-row retention SELECT and DELETE policies are missing.");
      console.log("  NO RETENTION login_attempts (restricted retention role)");
    }

    for (const table of ["audit_logs", "login_attempts"]) {
      const policies = byTable.get(table) ?? [];
      const tenantPolicy = policies.some((policy) =>
        String(policy.cmd ?? "").toUpperCase() === "SELECT" &&
        String(policy.roles ?? "").includes("app_user") &&
        String(policy.qual ?? "").includes("app.tenant_id") &&
        !String(policy.qual ?? "").includes("platform_audit_reader"),
      );
      const platformPolicy = policies.some((policy) =>
        String(policy.cmd ?? "").toUpperCase() === "SELECT" &&
        String(policy.roles ?? "").includes("platform_audit_reader") &&
        String(policy.qual ?? "").includes("tenant_id IS NULL"),
      );
      if (!tenantPolicy || !platformPolicy) {
        problems.push(table + ": tenant-only app_user policy or dedicated platform-reader policy is missing.");
        console.log("  UNSCOPED  " + table + " (platform audit boundary)");
      } else {
        console.log("  scoped    " + table + " (tenant role vs platform audit role)");
      }
    }

    const staffSelfDelete = (byTable.get("staff_users") ?? []).some(
      (policy) =>
        String(policy.policyname ?? "") === "staff_users_delete_identity" &&
        String(policy.cmd ?? "").toUpperCase() === "DELETE" &&
        String(policy.qual ?? "").includes("app.identity_id"),
    );
    if (!staffSelfDelete) {
      problems.push("staff_users: identity-scoped cleanup policy is missing.");
      console.log("  NO SELF DELETE staff_users (account deletion)");
    } else {
      console.log("  self-delete staff_users (identity-scoped cleanup)");
    }

    const auditAnonymise = (byTable.get("audit_logs") ?? []).some(
      (policy) =>
        String(policy.cmd ?? "").toUpperCase() === "UPDATE" &&
        String(policy.qual ?? "").includes("app.identity_id") &&
        String(policy.with_check ?? "").includes("actor_identity_id IS NULL"),
    );
    if (!auditAnonymise) {
      problems.push("audit_logs: no identity-bound actor anonymisation policy exists.");
      console.log("  NO ANONYMISATION audit_logs (actor metadata)");
    } else {
      console.log("  anonymisation audit_logs (identity-bound metadata clearing)");
    }

    const auditTrigger = await prisma.$queryRaw`
      SELECT EXISTS (
        SELECT 1 FROM pg_trigger
         WHERE tgrelid = 'public.audit_logs'::regclass
           AND tgname = 'audit_log_anonymisation_only'
           AND NOT tgisinternal
      ) AS present
    `;
    if (!auditTrigger[0]?.present) {
      problems.push("audit_logs: immutable-evidence anonymisation trigger is missing.");
      console.log("  NO TRIGGER audit_logs (immutable evidence)");
    } else {
      console.log("  trigger   audit_logs (immutable evidence)");
    }

    const expiredDelete = (byTable.get("login_attempts") ?? []).some(
      (policy) => String(policy.cmd ?? "").toUpperCase() === "DELETE" && String(policy.qual ?? "").includes("90 days"),
    );
    if (!expiredDelete) {
      problems.push("login_attempts: no database-enforced 90-day expiry delete policy exists.");
      console.log("  NO RETENTION login_attempts (90-day expiry)");
    } else {
      console.log("  retention login_attempts (90-day expiry)");
    }

    // The memberships are app-filtered on purpose: the brief's rule is
    // that reading your OWN memberships is what the database already
    // permits, and the instruction is not to widen it. What matters is
    // that it has NOT been widened into a platform-wide read.
    //
    // The baseline is `USING (true)`, set by migration 0026 — before this
    // work, and deliberately not changed by migration 0031. The table is
    // enabled but not forced, so the application filters it.
    //
    // NOTE ON THE EXPRESSION: `pg_policies.qual` holds the EXPRESSION
    // only — the text between "USING (" and ")", or "true" on its own.
    // It never contains the word "USING". An earlier version of this
    // check looked for the literal string "USING (true)" in that column,
    // which could never match, so it reported the table as changed on
    // every database including a correctly migrated one. A check that
    // fails on a healthy system is a check nobody can act on.
    //
    // So the comparison is against the baseline expression itself: the
    // SELECT policy's qual must still be exactly "true".
    const membershipPolicies = byTable.get("tenant_memberships") ?? [];
    const membershipSelect = membershipPolicies.find(
      (policy) => String(policy.cmd ?? "").toUpperCase() === "SELECT",
    );

    if (!membershipSelect) {
      problems.push(
        "tenant_memberships: there is no SELECT policy on it. The application filters the table, so the policy has to be the app-filtered one — it cannot be left to the table owner.",
      );
      console.log("  CHANGED   tenant_memberships (no SELECT policy)");
    } else {
      const qual = String(membershipSelect.qual ?? "")
        .trim()
        .toLowerCase();

      if (qual !== "true") {
        problems.push(
          "tenant_memberships: the read policy is no longer the app-filtered one. If it has been narrowed, the application layer must set a context for it; if it has been widened, it is a hole.",
        );
        console.log("  CHANGED   tenant_memberships");
      } else {
        console.log("  app-filtered tenant_memberships");
      }
    }
  } finally {
    await prisma.$disconnect();
  }

  console.log();

  if (problems.length > 0) {
    console.error("Tenant isolation is incomplete:\n");
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error(
      "\nRun the migrations:  npm run db:migrate\n",
    );
    process.exit(1);
  }

  console.log("Tenant isolation is complete. Every scoped table is protected.");
  console.log(
    `\n${NOT_FORCED_TABLES.size} table(s) are filtered by the application rather than by the database:`,
  );
  for (const table of NOT_FORCED_TABLES) {
    console.log(`  - ${table}`);
  }
  console.log(
    "  These are read before the tenant is known, or crossed on purpose by a system job.",
  );
}

main().catch((error) => {
  console.error("Could not run the check:", error instanceof Error ? error.message : error);
  process.exit(1);
});
