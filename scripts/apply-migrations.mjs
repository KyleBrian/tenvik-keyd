#!/usr/bin/env node
/**
 * Apply every SQL migration, in order, in one run.
 *
 * WHY THIS EXISTS
 *
 * The migrations in prisma/migrations/ are plain .sql files, not the folder
 * layout `prisma migrate deploy` expects, so `migrate deploy` silently applies
 * nothing. The only thing that applied them was a hand-written list in
 * package.json — and that list stopped at 0003. Migrations 0004, 0005 and 0006
 * were never run by it.
 *
 * That is not a cosmetic gap. 0005 and 0006 are the files that turn on
 * row-level security for `password_reset_tokens` and `network_session_logs`.
 * A database set up with the old script has those two tables with NO tenant
 * policy: the first holds the hash of every password-reset token, the second
 * holds every subscriber's MAC and IP. One missing WHERE clause and a
 * compromised application role reads another operator's subscribers.
 *
 * So: one script, every file, sorted, and it fails loudly if one fails.
 *
 * Usage:  node scripts/apply-migrations.mjs
 */

import { readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { loadEnv, databaseUrl } from "./load-env.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const migrationsDir = join(root, "prisma", "migrations");
const schemaPath = join(root, "prisma", "schema.prisma");

// Next.js loads .env; a plain Node script does not. Without this the script
// reports "DATABASE_URL is not set" on a machine where .env is present and
// correct, which reads like a misconfiguration and sends the operator
// looking in the wrong place entirely.
loadEnv({ root });

if (!databaseUrl()) {
  console.error(
    "No database connection string is set. The migrations need one — POSTGRES_PRISMA_URL, or DATABASE_URL.",
  );
  process.exit(1);
}

const files = readdirSync(migrationsDir)
  .filter((name) => name.endsWith(".sql"))
  .sort();

if (files.length === 0) {
  console.error(`No .sql files found in ${migrationsDir}.`);
  process.exit(1);
}

// The SQL files are additive constraint/RLS migrations. The base tables come
// from the Prisma schema, so an ephemeral CI database must be bootstrapped
// before 0002 tries to alter journal_lines. Keep this automatic only for CI
// and tests; production setup runs db:push explicitly through db:setup.
if (process.env.CI === "true" || process.env.NODE_ENV === "test") {
  const prisma = join(root, "node_modules", ".bin", "prisma");
  console.log("Creating the Prisma base schema for the disposable database...\n");
  const bootstrap = spawnSync(
    prisma,
    ["db", "push", "--skip-generate"],
    { stdio: "inherit" },
  );

  if (bootstrap.status !== 0) {
    console.error("The Prisma base schema could not be created.");
    process.exit(bootstrap.status ?? 1);
  }
}

console.log(`Applying ${files.length} migration(s) in order:\n`);

for (const file of files) {
  process.stdout.write(`  ${file} ... `);

  // The local binary, not `npx`. `npx` reaches for the network when a
  // package is missing, and a gate that quietly downloads a different
  // version of the tool it is supposed to be testing is not a gate.
  const prisma = join(root, "node_modules", ".bin", "prisma");
  const result = spawnSync(
    prisma,
    [
      "db",
      "execute",
      "--file",
      join(migrationsDir, file),
      "--schema",
      schemaPath,
    ],
    { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" },
  );

  if (result.status !== 0) {
    console.log("FAILED");
    console.error(
      `\n${file} did not apply. The database is now in a partial state — fix the cause and run this again; every file in this script is safe to re-run.\n`,
    );
    if (result.stderr) console.error(result.stderr.trim());
    if (result.stdout) console.error(result.stdout.trim());
    process.exit(result.status ?? 1);
  }

  console.log("ok");
}

console.log("\nAll migrations applied.");
console.log(
  "Now verify the tenant isolation actually landed:  npm run db:verify",
);
