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

/** Tables that carry no tenant but still need a policy of their own. */
const EXTRA_POLICY_TABLES = ["journal_lines"];

/**
 * The tables the database does NOT filter, and why.
 *
 * PostgreSQL does not apply a table's policies to the role that owns it,
 * so migration 0010 turns on FORCE ROW LEVEL SECURITY to make them apply
 * to the application role as well.
 *
 * These six cannot be forced, because the platform has to read them
 * BEFORE it knows which tenant the caller belongs to, or because a
 * system-level job crosses tenants on purpose:
 *
 *   staff_users           sign-in looks the operator up by email
 *   sessions              looked up by token, before the tenant is known
 *   password_reset_tokens looked up by the token in the email
 *   payment_intents       the M-Pesa callback carries a merchant reference
 *   payment_events        the same callback
 *   job_queue             the job runner claims work for every operator
 *
 * They keep RLS enabled with their policies in place, and the application
 * layer filters them. That residual risk is written down rather than
 * hidden.
 */
const NOT_FORCED_TABLES = new Set([
  "staff_users",
  "sessions",
  "password_reset_tokens",
  "payment_intents",
  "payment_events",
  "job_queue",
  // The memberships are read before the tenant is known, because CHOOSING
  // the organisation is the act of determining the tenant. The same
  // information is already readable through staff_users, which is exempt
  // for the same reason, so this adds no exposure.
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
