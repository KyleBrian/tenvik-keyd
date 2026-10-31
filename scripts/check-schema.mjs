#!/usr/bin/env node
/**
 * Compare the database against the Prisma schema, column by column.
 *
 * WHY THIS EXISTS
 * ---------------
 * The schema lives in two places and they do not agree.
 *
 * `prisma/schema.prisma` is the truth about what the application expects.
 * `prisma/migrations/*.sql` is the truth about what a deployment actually
 * got. A column that exists in the schema but in no migration file exists
 * ONLY in a database that somebody ran `prisma db push` against.
 *
 * And `npm run db:migrate` — the command the docs tell an operator to run —
 * applies the SQL files. It does NOT reconcile the database with the schema.
 * So a column that was added to the schema without a migration is invisible
 * to the migration path, and it is missing from every deployed database that
 * was not pushed with that exact schema.
 *
 * That failure is invisible until it is fatal. The deployment boots, the
 * website works, the dashboard loads, and one page throws:
 *
 *     Invalid `prisma.voucher.createMany()` invocation:
 *     The column `radius_username` does not exist in the current database.
 *
 * It is a 500 with an empty body, because the error happens on a route whose
 * failure path is not written down. The operator sees a broken button and a
 * log line that names a column nobody remembers adding.
 *
 * So the comparison is made instead of remembered. This script reads the
 * schema, asks the database what columns it actually has, and names every
 * difference. A missing column is a bug, and this exits non-zero so a
 * release gate can fail on it.
 *
 * Usage:  node scripts/check-schema.mjs
 *
 * The exit code is 0 when the database matches the schema, 1 when it does
 * not, and 1 when the check could not run at all.
 */

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { loadEnv, databaseUrl } from "./load-env.mjs";
import { parseModels } from "./schema-model.mjs";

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
 * The schema reader lives in its own file, because it is the part of this
 * check that can be tested without a database.
 */
async function main() {
  const source = readFileSync(schemaPath, "utf8");
  const models = parseModels(source);

  const prisma = new PrismaClient();
  const problems = [];
  const notes = [];

  try {
    const rows = await prisma.$queryRaw`
      SELECT table_name, column_name, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public'
    `;

    const byTable = new Map();
    for (const row of rows) {
      if (!byTable.has(row.table_name)) byTable.set(row.table_name, new Map());
      byTable.get(row.table_name).set(row.column_name, row);
    }

    let checkedColumns = 0;

    for (const { table, columns } of models) {
      const actual = byTable.get(table);

      if (!actual) {
        problems.push(
          `${table}: the table does not exist. The application will throw on the first query that touches it.`,
        );
        console.log(`  MISSING TABLE  ${table}`);
        continue;
      }

      for (const { column, optional } of columns) {
        checkedColumns += 1;
        const row = actual.get(column);

        if (!row) {
          problems.push(
            `${table}.${column}: the column does not exist in the database. Every query that selects it fails with "The column \`${column}\` does not exist in the current database" (Prisma P2022).`,
          );
          console.log(`  MISSING       ${table}.${column}`);
          continue;
        }

        // The schema says the column is optional and the database says it is
        // NOT NULL. Every insert that leaves it out fails. The other
        // direction — optional in the database, required in the schema — is
        // safe, because the application always sends it.
        const dbNotNull = row.is_nullable === "NO";
        if (dbNotNull && optional) {
          problems.push(
            `${table}.${column}: the schema makes this field optional but the column is NOT NULL in the database. An insert that omits it fails.`,
          );
          console.log(`  NOT NULL      ${table}.${column}`);
        }
      }
    }

    console.log(
      `\nChecked ${models.length} table(s) and ${checkedColumns} column(s) against the database.`,
    );
  } finally {
    await prisma.$disconnect();
  }

  console.log();

  if (problems.length > 0) {
    console.error("The database does not match the schema:\n");
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error(
      "\nThe schema is what the application expects. The migrations are what a\n" +
        "deployment actually receives. Where a column is in the schema but in\n" +
        "no migration file, `npm run db:migrate` will never add it — so the\n" +
        "column needs a migration of its own.\n\n" +
        "The fix is `npm run db:migrate`. It applies every .sql file in order,\n" +
        "and each one is written to be safe to run again.\n\n" +
        "Do NOT reach for `prisma db push` on a live database. It reconciles\n" +
        "by RESETTING when it cannot alter in place, and a reset on a\n" +
        "deployment that has customers in it is not a thing anybody wants to\n" +
        "discover.\n",
    );
    process.exit(1);
  }

  console.log("The database matches the schema. Every column the application names exists.");
  for (const note of notes) console.log(note);
}

main().catch((error) => {
  console.error(
    "Could not run the check:",
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});
