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
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { loadEnv, databaseUrl } from "./load-env.mjs";
import {
  ROOT,
  SCHEMA_PATH,
  LEDGER_STATEMENTS,
  LEDGER_TABLE,
  migrationSqlWithLedger,
  MIGRATION_LOCK_KEY,
  migrationFiles,
  hasBaseSchema,
} from "./migrations.mjs";

loadEnv({ root: ROOT });

const configuredDatabaseUrl = databaseUrl();
const migrationDatabaseUrl =
  process.env.POSTGRES_URL_NON_POOLING || configuredDatabaseUrl;

if (!migrationDatabaseUrl) {
  console.error(
    "No database connection string is set. The migrations need one — POSTGRES_URL_NON_POOLING, POSTGRES_PRISMA_URL, or DATABASE_URL.",
  );
  process.exit(1);
}

// Schema Engine DDL must not use Supabase's transaction-mode pooler. Use the
// dedicated migration URL for both this PrismaClient and its CLI subprocesses.
process.env.POSTGRES_PRISMA_URL = migrationDatabaseUrl;
process.env.DATABASE_URL = migrationDatabaseUrl;

/**
 * How to run the Prisma CLI, resolved for the platform we are actually on.
 *
 * WHY THIS IS NOT JUST `join(ROOT, "node_modules", ".bin", "prisma")`
 *
 * Because on Windows that path is a POSIX shell script. `node_modules/.bin/`
 * contains `prisma` (a `#!/bin/sh` shim), `prisma.cmd` (the Windows batch
 * shim) and `prisma.ps1`. `spawnSync` on Windows has no shell and no
 * shebang handling, so asking it to execute the extensionless file fails
 * with ENOENT and `status: null`.
 *
 * The failure was invisible, which is what made it expensive. `existsSync`
 * passed — the file IS there — and the code reported `ok: false` with an
 * EMPTY output string, because `result.stdout` and `result.stderr` are both
 * empty when the process never started, and `result.error` was never read.
 * The symptom was a runner that printed
 *
 *     Could not create the base schema:
 *
 * and then nothing at all — on a Windows machine where the same file applied
 * perfectly when the command was typed by hand. An error message with no
 * error in it is worse than no message, because it sends the reader looking
 * for a bug in their SQL.
 *
 * AND WHY IT DOES NOT SIMPLY RUN `prisma.cmd`
 *
 * Because Node will not. Since the fix for CVE-2024-27980, `spawnSync` of a
 * `.cmd` file without `shell: true` fails with `EINVAL` — Node refuses to
 * hand a batch file to CreateProcess because the argument escaping is not
 * safe. Turning `shell: true` on would reintroduce exactly the injection
 * hole that change closed.
 *
 * So the CLI is run the way npm's own shims run it: as `node build/index.js`.
 * That is a real executable, it needs no shell, and it behaves identically
 * on every platform. The entry point is read from the package's own `bin`
 * field rather than hardcoded, so a Prisma release that moves it does not
 * silently break the migration runner.
 */
function resolvePrismaCommand() {
  const packageJson = join(ROOT, "node_modules", "prisma", "package.json");
  if (existsSync(packageJson)) {
    try {
      const pkg = JSON.parse(readFileSync(packageJson, "utf8"));
      const entry =
        typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.prisma;
      if (entry) {
        const script = join(ROOT, "node_modules", "prisma", entry);
        if (existsSync(script)) {
          return { command: process.execPath, prefix: [script] };
        }
      }
    } catch {
      // A package.json that cannot be parsed falls through to the shims.
    }
  }

  // Fallbacks, in order of preference: a real executable, then the batch
  // shim which requires a shell.
  const bin = join(ROOT, "node_modules", ".bin");
  if (process.platform === "win32") {
    const cmd = join(bin, "prisma.cmd");
    if (existsSync(cmd)) return { command: cmd, prefix: [], shell: true };
  } else {
    const shim = join(bin, "prisma");
    if (existsSync(shim)) return { command: shim, prefix: [] };
  }

  return null;
}

const prismaCommand = resolvePrismaCommand();

/** Run the Prisma CLI. Returns { ok, output }. */
function runPrisma(args, input) {
  if (!prismaCommand) {
    return {
      ok: false,
      output:
        "The Prisma CLI is not installed in this environment (no prisma entry point under node_modules/prisma).\n" +
        "The migrations cannot be applied without it. Install dependencies first:\n" +
        "  pnpm install\n",
    };
  }

  const result = spawnSync(
    prismaCommand.command,
    [...prismaCommand.prefix, ...args],
    {
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      encoding: "utf8",
      env: process.env,
      ...(input === undefined ? {} : { input }),
      shell: prismaCommand.shell === true,
    },
  );

  // `spawnSync` reports a process that never started through `error`, not
  // through a non-zero status. Without this the reason is silently lost.
  if (result.error) {
    return {
      ok: false,
      output: `could not run ${prismaCommand.command}: ${result.error.message}`,
    };
  }

  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  return {
    ok: result.status === 0,
    output:
      output ||
      (result.status === 0
        ? ""
        : `the Prisma CLI exited with status ${result.status} and wrote nothing to stdout or stderr.`),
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
    // Inspect the migration principal before creating the ledger schema or
    // attempting any migration DDL. This must run first: CREATE SCHEMA for the
    // ledger itself requires database CREATE, and would otherwise fail before
    // the diagnostic can explain the missing privilege.
    const [migrationPrincipal] = await prisma.$queryRaw`
      SELECT
        current_user AS role,
        current_database() AS database,
        current_setting('server_version_num')::integer AS server_version_num,
        r.rolsuper AS is_superuser,
        (r.rolsuper OR r.rolcreaterole) AS can_create_roles,
        has_database_privilege(current_user, current_database(), 'CREATE') AS database_create,
        pg_get_userbyid(nsp.nspowner) AS public_schema_owner,
        has_schema_privilege(current_user, 'public', 'USAGE') AS public_usage,
        has_schema_privilege(current_user, 'public', 'CREATE') AS public_create,
        (to_regnamespace('tenvik_migrations') IS NOT NULL) AS ledger_schema_exists,
        CASE
          WHEN to_regnamespace('tenvik_migrations') IS NULL
            THEN has_database_privilege(current_user, current_database(), 'CREATE')
          ELSE has_schema_privilege(current_user, 'tenvik_migrations', 'USAGE')
            AND has_schema_privilege(current_user, 'tenvik_migrations', 'CREATE')
        END AS ledger_schema_writable,
        EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') AS app_user_exists,
        CASE
          WHEN r.rolsuper OR (r.rolcreaterole AND current_setting('server_version_num')::integer < 160000) THEN true
          ELSE EXISTS (
            SELECT 1
              FROM pg_auth_members am
              JOIN pg_roles target_role ON target_role.oid = am.roleid
             WHERE am.member = r.oid
               AND target_role.rolname = 'app_user'
               AND am.admin_option
          )
        END AS app_user_admin_option,
        CASE
          WHEN r.rolsuper OR (r.rolcreaterole AND current_setting('server_version_num')::integer < 160000) THEN true
          WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'platform_audit_reader') THEN true
          ELSE EXISTS (
            SELECT 1 FROM pg_auth_members am
            JOIN pg_roles target_role ON target_role.oid = am.roleid
            WHERE am.member = r.oid
              AND target_role.rolname = 'platform_audit_reader'
              AND am.admin_option
          )
        END AS platform_audit_reader_admin_option,
        CASE
          WHEN r.rolsuper OR (r.rolcreaterole AND current_setting('server_version_num')::integer < 160000) THEN true
          WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'identity_retention') THEN true
          ELSE EXISTS (
            SELECT 1 FROM pg_auth_members am
            JOIN pg_roles target_role ON target_role.oid = am.roleid
            WHERE am.member = r.oid
              AND target_role.rolname = 'identity_retention'
              AND am.admin_option
          )
        END AS identity_retention_admin_option,
        CASE
          WHEN r.rolsuper OR (r.rolcreaterole AND current_setting('server_version_num')::integer < 160000) THEN true
          WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'login_attempt_retention') THEN true
          ELSE EXISTS (
            SELECT 1 FROM pg_auth_members am
            JOIN pg_roles target_role ON target_role.oid = am.roleid
            WHERE am.member = r.oid
              AND target_role.rolname = 'login_attempt_retention'
              AND am.admin_option
          )
        END AS login_attempt_retention_admin_option
      FROM pg_roles r
      JOIN pg_namespace nsp ON nsp.nspname = 'public'
      WHERE r.rolname = current_user
    `;
    if (!migrationPrincipal) {
      throw new Error("could not inspect the migration connection privileges");
    }

    console.log(
      `Migration connection: role=${migrationPrincipal.role}, database=${migrationPrincipal.database}, postgres_version=${migrationPrincipal.server_version_num}, superuser=${migrationPrincipal.is_superuser}, createrole=${migrationPrincipal.can_create_roles}, database_create=${migrationPrincipal.database_create}, public_owner=${migrationPrincipal.public_schema_owner}, public_usage=${migrationPrincipal.public_usage}, public_create=${migrationPrincipal.public_create}, ledger_schema_exists=${migrationPrincipal.ledger_schema_exists}, ledger_schema_writable=${migrationPrincipal.ledger_schema_writable}, app_user_exists=${migrationPrincipal.app_user_exists}, app_user_admin_option=${migrationPrincipal.app_user_admin_option}, platform_audit_reader_admin_option=${migrationPrincipal.platform_audit_reader_admin_option}, identity_retention_admin_option=${migrationPrincipal.identity_retention_admin_option}, login_attempt_retention_admin_option=${migrationPrincipal.login_attempt_retention_admin_option}`,
    );

    const privilegeFailures = [];
    if (!migrationPrincipal.public_usage || !migrationPrincipal.public_create) {
      privilegeFailures.push('USAGE and CREATE on schema public');
    }
    if (!migrationPrincipal.can_create_roles) {
      privilegeFailures.push('CREATEROLE (migration 0040 creates/alters NOLOGIN roles and grants role membership)');
    }
    if (!migrationPrincipal.ledger_schema_writable) {
      privilegeFailures.push(
        migrationPrincipal.ledger_schema_exists
          ? 'USAGE and CREATE on schema tenvik_migrations'
          : 'CREATE on the database (to create schema tenvik_migrations)',
      );
    }
    if (!migrationPrincipal.app_user_exists) {
      privilegeFailures.push('the app_user database role (required by migration grants)');
    } else if (!migrationPrincipal.app_user_admin_option) {
      privilegeFailures.push('ADMIN OPTION on app_user (migration 0040 grants app_user membership to the migration principal)');
    }
    for (const [role, hasAdminOption] of [
      ['platform_audit_reader', migrationPrincipal.platform_audit_reader_admin_option],
      ['identity_retention', migrationPrincipal.identity_retention_admin_option],
      ['login_attempt_retention', migrationPrincipal.login_attempt_retention_admin_option],
    ]) {
      if (!hasAdminOption) {
        privilegeFailures.push(`ADMIN OPTION on ${role} (migration 0040 reuses and grants membership in this role)`);
      }
    }
    if (privilegeFailures.length > 0) {
      const missingAppRole = !migrationPrincipal.app_user_exists;
      throw new Error(
        `database role "${migrationPrincipal.role}" is not a valid migration principal; missing: ${privilegeFailures.join('; ')}.` +
          (missingAppRole
            ? " Provision the required app_user role in this database before running migrations; this role is a migration prerequisite, not a replacement for the trusted migration connection."
            : " Configure POSTGRES_URL_NON_POOLING to use the trusted Supabase migration-owner connection.") +
          " Do not grant elevated migration privileges to app_user or the runtime connection.",
      );
    }

    // Commit the ledger before the Prisma CLI subprocesses need to update it.
    // Each migration script includes its ledger write, so both commit together.
    for (const statement of LEDGER_STATEMENTS) {
      await prisma.$executeRawUnsafe(statement);
    }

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

        // 2. Read the committed ledger. It was created before this transaction
        // so the CLI connection can update it in the same script as each migration.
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

          const result = runPrisma(
            ["db", "execute", "--stdin", "--schema", SCHEMA_PATH],
            migrationSqlWithLedger(file),
          );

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
