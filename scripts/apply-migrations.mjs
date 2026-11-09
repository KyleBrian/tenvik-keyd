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
 * WHAT CHANGED, AND WHY
 *
 * Three things were wrong with the version this replaced. All three of them
 * had the same effect — a deployment whose database was quietly a long way
 * behind the code, and an operator with no way to find out which migrations
 * their database had actually run.
 *
 * 1. IT COULD NOT BRING AN EMPTY DATABASE UP AT ALL.
 *
 *    `prisma db execute` validates the SQL against the live database before
 *    it runs it: a file that alters `journal_lines` is refused with
 *
 *        The underlying table for model `journal_lines` does not exist.
 *
 *    So the migrations — every one of which assumes the tables are already
 *    there — could only ever run against a database that had been created by
 *    `prisma db push` first. The CI job applied the migrations to a brand new
 *    Postgres service and never pushed, so it could not have worked.
 *
 *    Now the script creates the base schema itself when the database has none,
 *    and never touches a database that already has tables — a push reconciles
 *    by RESETTING when it cannot alter in place, and a reset on a deployment
 *    with customers in it is not a thing anybody wants to discover.
 *
 * 2. IT COULD NOT SAY WHAT HAD ALREADY BEEN APPLIED.
 *
 *    There was no ledger, so the only answer to "which migrations does this
 *    database have?" was "run them all again and watch". Now every file is
 *    recorded in tenvik_migrations.applied_migrations as it is applied, and
 *    `npm run db:status` prints the difference between the files in the
 *    repository and the files the database has run.
 *
 * 3. IT WAS NOT SAFE TO RUN TWICE.
 *
 *    The script's own failure message promised that every file was safe to
 *    re-run. It was not: migration 0019 created a policy without dropping it
 *    first, so a second run died with
 *
 *        ERROR: policy "tenant_memberships_read" for table
 *        "tenant_memberships" already exists
 *
 *    and left the deployment's database half-migrated. The SQL has been fixed
 *    to match the promise.
 *
 * AND THE LOCK
 *
 * Three replicas of the application can start at the same time. Each one
 * applies migrations before it serves traffic, and without a lock they would
 * apply the same file at the same time. So this script takes a PostgreSQL
 * advisory lock first, and holds it for the whole run. The second replica
 * waits, and then finds everything already applied.
 *
 * Usage:  node scripts/apply-migrations.mjs [--status]
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { loadEnv, databaseUrl } from "./load-env.mjs";
import {
  ROOT,
  SCHEMA_PATH,
  LEDGER_STATEMENTS,
  LEDGER_TABLE,
  MIGRATION_LOCK_KEY,
  migrationFiles,
  hasBaseSchema,
} from "./migrations.mjs";

loadEnv({ root: ROOT });

if (!databaseUrl()) {
  console.error(
    "No database connection string is set. The migrations need one — POSTGRES_PRISMA_URL, or DATABASE_URL.",
  );
  process.exit(1);
}

const prismaBinary = join(ROOT, "node_modules", ".bin", "prisma");

/** Run the Prisma CLI. Returns { ok, output }. */
function runPrisma(args) {
  if (!existsSync(prismaBinary)) {
    return {
      ok: false,
      output:
        "The Prisma CLI is not installed in this environment (node_modules/.bin/prisma is missing).\n" +
        "The migrations cannot be applied without it.",
    };
  }
  const result = spawnSync(prismaBinary, args, {
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    env: process.env,
  });
  return {
    ok: result.status === 0,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim(),
  };
}

/** Indent a block of output so it reads as part of the log. */
function indent(text) {
  return text
    .split("\n")
    .map((line) => `    ${line}`)
    .join("\n");
}

/** The files the database has already run. */
async function readLedger(tx) {
  const rows = await tx.$queryRawUnsafe(
    `SELECT filename, checksum, applied_at FROM ${LEDGER_TABLE}`,
  );
  return new Map(rows.map((row) => [row.filename, row]));
}

/** The base schema, for a database that has none. */
function createBaseSchema() {
  console.log(
    "  the database has no platform schema — creating it from prisma/schema.prisma",
  );
  const result = runPrisma(["db", "push", "--skip-generate", "--accept-data-loss"]);
  if (!result.ok) {
    console.error("\nCould not create the base schema:\n");
    console.error(result.output);
    console.error(
      "\nThis usually means the database is reachable but the account cannot create tables in it.\n",
    );
    process.exit(1);
  }
  if (result.output) console.log(indent(result.output));
}

async function main() {
  const statusOnly = process.argv.includes("--status");
  const files = migrationFiles();

  if (files.length === 0) {
    console.error("No .sql files found in prisma/migrations/.");
    process.exit(1);
  }

  const prisma = new PrismaClient();

  try {
    // The whole run is one transaction, which is what holds the advisory
    // lock. `pg_advisory_xact_lock` is released when the transaction ends —
    // including when it is rolled back — so a crashed run does not leave the
    // database locked for the next hour.
    await prisma.$transaction(
      async (tx) => {
        // The lock. `SELECT 1 FROM pg_advisory_xact_lock(...)` rather than
        // `SELECT pg_advisory_xact_lock(...)`, because the function returns
        // void and Prisma cannot deserialise a void column.
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${MIGRATION_LOCK_KEY})`;

        // 1. The base schema.
        //
        //    Only when the database has no platform tables at all. A database
        //    that has SOME tables is a live one, and a push on a live database
        //    is how a deployment loses its data.
        if (!(await hasBaseSchema(tx))) {
          if (statusOnly) {
            console.log(
              "\nThe database has no platform schema yet. Every migration is pending.\n",
            );
          } else {
            createBaseSchema();
            if (!(await hasBaseSchema(tx))) {
              throw new Error(
                "the base schema was not created — the database still has no `tenants` table",
              );
            }
          }
        }

        // 2. The ledger.
        for (const statement of LEDGER_STATEMENTS) {
          await tx.$executeRawUnsafe(statement);
        }
        const applied = await readLedger(tx);

        // 3. The migrations.
        const pending = [];
        const changed = [];

        for (const file of files) {
          const record = applied.get(file.name);
          if (!record) {
            pending.push(file);
            continue;
          }
          if (record.checksum !== file.checksum) {
            changed.push(file);
            pending.push(file);
          }
        }

        if (statusOnly) {
          report(files, applied, pending, changed);
          // A pending migration is a database that is behind the code, and
          // this command is used as a gate. So it fails when there is
          // something to apply, and passes when there is not.
          if (pending.length > 0) {
            process.exitCode = 1;
          }
          return;
        }

        console.log(`Applying migrations to the database:\n`);

        for (const file of files) {
          const record = applied.get(file.name);
          if (record && record.checksum === file.checksum) {
            console.log(`  ${file.name} ... already applied`);
            continue;
          }
          if (record) {
            console.log(
              `  ${file.name} ... CHANGED since it was applied (${record.checksum} -> ${file.checksum})`,
            );
            console.log(
              `    the file was edited after it ran. Applying it again; every migration is written to be safe to re-run.`,
            );
          }

          process.stdout.write(`  ${file.name} ... `);

          const result = runPrisma([
            "db",
            "execute",
            "--file",
            file.path,
            "--schema",
            SCHEMA_PATH,
          ]);

          if (!result.ok) {
            console.log("FAILED");
            console.error(
              `\n${file.name} did not apply.\n\n` +
                `The statements in this file were rolled back — prisma db execute runs a\n` +
                `file in one transaction — but the files before it have been applied, so\n` +
                `the database is in a partial state. Fix the cause and run this again;\n` +
                `every file in this script is safe to re-run.\n\n`,
            );
            if (result.output) console.error(result.output.trim());
            throw new Error(`${file.name} did not apply`);
          }

          await tx.$executeRawUnsafe(
            `INSERT INTO ${LEDGER_TABLE} (filename, checksum) VALUES ($1, $2)
             ON CONFLICT (filename) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = now()`,
            file.name,
            file.checksum,
          );

          console.log("ok");
        }

        console.log("\nAll migrations applied.");
        console.log(
          "Now verify the tenant isolation actually landed:  npm run db:verify",
        );
      },
      {
        // The run can take a while on a slow link, and a second replica
        // waits for the lock for as long as the first one needs.
        timeout: 15 * 60 * 1000,
        maxWait: 2 * 60 * 1000,
      },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\nThe migrations did not finish: ${message}\n`);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

/** The report `db:status` prints. */
function report(files, applied, pending, changed) {
  console.log("\nMigrations\n");

  for (const file of files) {
    const record = applied.get(file.name);
    const when = record
      ? new Date(record.applied_at).toISOString().slice(0, 19).replace("T", " ")
      : "";
    if (!record) {
      console.log(`  pending   ${file.name}`);
    } else if (record.checksum !== file.checksum) {
      console.log(`  CHANGED   ${file.name}  (applied ${when})`);
    } else {
      console.log(`  applied   ${file.name}  (${when})`);
    }
  }

  const pendingCount = pending.length;
  const changedCount = changed.length;

  console.log("");
  if (pendingCount === 0) {
    console.log(
      `Every migration has been applied. ${files.length} file(s), nothing pending.`,
    );
  } else {
    console.log(
      `${pendingCount} migration(s) have not been applied${changedCount ? ` (${changedCount} of them were edited after they ran)` : ""}.`,
    );
    console.log("Apply them with:  npm run db:migrate");
  }
  console.log("");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
