#!/usr/bin/env node
/**
 * The Vercel build.
 *
 * WHY THIS EXISTS
 *
 * `vercel.json` used to say `"buildCommand": "next build"`, which builds
 * the application and nothing else. The migrations were never run by the
 * Vercel build — they were run by the container's entrypoint, on self-hosted deployments,
 * and nowhere else. So a build made on Vercel and a
 * database that had never been migrated were two things that happened to be
 * called "the deployment", and only one of them applied the schema.
 *
 * WHAT IT DOES
 *
 * On a PRODUCTION build, it applies every pending migration first and then
 * builds. If a migration fails, the build fails, and the running version is
 * left exactly as it was — the same rule the self-hosted container entrypoint follows.
 *
 * On a PREVIEW build it does not touch the database at all. This matters
 * more than it looks:
 *
 *   * A preview build must not migrate the production database. A preview
 *     is built from a branch, and a branch can be behind the main branch.
 *     Applying an older branch's migrations to the production database, in
 *     an order the ledger cannot undo, is how a database ends up with a
 *     schema no release matches.
 *   * Preview builds run constantly and in parallel, so they would
 *     contend for the migration lock on every single one.
 *
 * The runner is the same one the container uses, so the ledger, the
 * advisory lock and the "every .sql file, in order" guarantee are the same
 * ones. `pnpm db:status` afterwards says what was applied.
 *
 * Environment:
 *
 *   VERCEL_ENV   "production", "preview" or "development". Set by Vercel.
 */

import { spawnSync } from "node:child_process";

const environment = process.env.VERCEL_ENV ?? "development";
const isProduction = environment === "production";

/** Run a command, and stop the build if it fails. */
function run(command, args, label) {
  console.log(`\n> ${label}`);
  const result = spawnSync(command, args, { stdio: "inherit" });

  if (result.error) {
    console.error(`${label} could not be started: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`${label} failed with exit code ${result.status}.`);
    process.exit(result.status ?? 1);
  }
}

if (isProduction) {
  run("node", ["scripts/apply-migrations.mjs"], "Applying the migrations");
  run("node", ["scripts/apply-migrations.mjs", "--status"], "The migration ledger");
  // The migration runner may use POSTGRES_URL_NON_POOLING while the app's
  // Prisma client uses POSTGRES_PRISMA_URL. Check the runtime connection too:
  // a successful migration against one URL must not ship code against another
  // database whose schema is still behind (for example, missing nas_device_id).
  run("node", ["scripts/check-schema.mjs"], "Verifying the runtime database schema");
} else {
  console.log(
    `\nA ${environment} build. The migrations are not applied from a build — only from a production one.`,
  );
}

run("pnpm", ["build"], "Building");
