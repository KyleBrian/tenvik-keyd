/**
 * The migration ledger, and the shared facts about the migration set.
 *
 * WHY A LEDGER EXISTS
 *
 * The migrations in prisma/migrations/ are plain .sql files applied with
 * `prisma db execute`, not the folder layout `prisma migrate deploy` expects.
 * So there is no `_prisma_migrations` table, and nothing anywhere records
 * which files a given database has actually run.
 *
 * The consequence is that "is this database migrated?" has no answer. You can
 * look at the tables, and you can compare the columns against the Prisma
 * schema — `npm run db:check` does that — but neither of those can tell you
 * that migration 0015 never ran on a database whose columns happen to match,
 * or that the migrations stopped halfway through 0019 and left the policies
 * half-written. That question is exactly the one an operator asks when a
 * signup is failing on the deployment, and it is the question this table
 * answers.
 *
 * WHY THE LEDGER IS IN ITS OWN SCHEMA
 *
 * Because `prisma db push` reconciles the database against prisma/schema.prisma
 * — and a table that is not in the schema is one it will try to DROP. The
 * ledger has to outlive a schema sync, so it lives in a schema Prisma does not
 * manage. Prisma only manages `public` here, because the datasource block
 * declares no `schemas` list, so `tenvik_migrations` is untouched by a push
 * and by a migrate alike.
 *
 * WHY THE LEDGER IS NOT THE ONLY SAFETY
 *
 * A ledger says which files ran. It does not stop a file from failing
 * halfway. So the runner also:
 *
 *   * wraps every file in a transaction, so a failure rolls that file back
 *     rather than leaving half of it applied, and
 *   * requires the SQL itself to be safe to re-run, because a file that
 *     failed is not recorded and will be run again.
 */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** The repository root, which is the parent of scripts/. */
export const ROOT = resolve(here, "..");

/** Where the .sql files live. */
export const MIGRATIONS_DIR = join(ROOT, "prisma", "migrations");

/** The Prisma schema file, which `prisma db execute` is pointed at. */
export const SCHEMA_PATH = join(ROOT, "prisma", "schema.prisma");

/** The schema the ledger lives in. Not managed by Prisma. */
export const LEDGER_SCHEMA = "tenvik_migrations";

/** The ledger table. */
export const LEDGER_TABLE = `${LEDGER_SCHEMA}.applied_migrations`;

/**
 * The advisory lock key.
 *
 * Every process that wants to migrate takes this lock first, so that three
 * replicas of the application starting at the same time cannot apply the same
 * file at the same time. It is an arbitrary constant; what matters is that it
 * is the same number everywhere and that it does not collide with anything
 * else in the database.
 */
export const MIGRATION_LOCK_KEY = 8_675_309;

/**
 * The DDL that creates the ledger. Safe to run every time.
 *
 * One statement per entry, because a prepared statement can only carry one
 * command — "cannot insert multiple commands into a prepared statement" is
 * what Postgres says when a client sends two at once.
 */
export const LEDGER_STATEMENTS = [
  `CREATE SCHEMA IF NOT EXISTS ${LEDGER_SCHEMA}`,
  `CREATE TABLE IF NOT EXISTS ${LEDGER_TABLE} (
     filename   text PRIMARY KEY,
     checksum   text        NOT NULL,
     applied_at timestamptz NOT NULL DEFAULT now()
   )`,
];

/**
 * The migration files, in the order they must be applied.
 *
 * Sorted by filename, which is what the platform has always done. The names
 * carry a numeric prefix for that reason — and they are not unique, because
 * two migrations were numbered 0014, two 0015, two 0016 and two 0017 at
 * different times. The sort is therefore by full filename, and the ledger
 * keys on the full filename, so two files with the same number never collide.
 */
/** Build a sorted migration list from flat SQL files and Prisma migration folders. */
export function migrationFilesFromEntries(entries, migrationsDir) {
  const files = [];
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(".sql")) {
      files.push({ name: entry.name, path: join(migrationsDir, entry.name) });
      continue;
    }
    if (entry.isDirectory()) {
      const path = join(migrationsDir, entry.name, "migration.sql");
      try {
        files.push({ name: entry.name, path, contents: readFileSync(path, "utf8") });
      } catch (error) {
        if (error?.code !== "ENOENT" && error?.code !== "EISDIR") throw error;
      }
    }
  }
  // ORDER IS A COMPARISON OF CODE POINTS, NOT A LOCALE COMPARISON.
  //
  // `localeCompare` reads the host's locale and its ICU data, so the same
  // repository can produce two different orders on two machines — and a
  // different order is a different migration run. This order decides which
  // file runs first, so it has to be the same everywhere, including on a
  // runner whose locale nobody chose.
  return files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).map(({ name, path, contents }) => ({
    name, path, checksum: checksumOf(contents ?? readFileSync(path, "utf8")),
  }));
}

/** All flat and directory-based migrations, in stable filename order. */
export function migrationFiles() {
  return migrationFilesFromEntries(readdirSync(MIGRATIONS_DIR, { withFileTypes: true }), MIGRATIONS_DIR);
}
function sqlLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

/** Build a migration and its ledger update as one SQL script. */
export function migrationSqlWithLedger(file) {
  const migration = readFileSync(file.path, "utf8").trimEnd();
  const ledger = `INSERT INTO ${LEDGER_TABLE} (filename, checksum) VALUES (${sqlLiteral(file.name)}, ${sqlLiteral(file.checksum)})\n` +
    `ON CONFLICT (filename) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = now();`;
  return `BEGIN;\n${migration}\n\n${ledger}\nCOMMIT;\n`;
}

/** A short, stable checksum of a file's contents. */
export function checksumOf(contents) {
  return createHash("sha256").update(contents).digest("hex").slice(0, 16);
}

/**
 * The table whose absence means "this database has no platform schema yet".
 *
 * `tenants` is the first table in the schema and every other table hangs off
 * it, so it is the one whose presence tells us the base schema exists.
 */
export const BASE_TABLE = "tenants";

/**
 * Does the database already have the base schema?
 *
 * The answer decides whether `prisma db push` may run. It may run when the
 * database is empty, because there is no data to lose and the push only
 * creates what the schema describes. It must NOT run when the database has
 * tables already, because a push reconciles by RESETTING when it cannot alter
 * in place, and a reset on a deployment with customers in it is not a thing
 * anybody wants to discover.
 *
 * The transaction client is passed as an object rather than as a bound
 * method, because a tagged template called as a bare function loses the `this`
 * that Prisma needs.
 */
export async function hasBaseSchema(tx) {
  // The interpolation is NOT quoted. In a Prisma tagged template the
  // interpolated value becomes a bind parameter, so writing
  //
  //     AND table_name = '${BASE_TABLE}'
  //
  // sends the literal string `'$1'` to Postgres and compares every table name
  // against it. The answer is always "no", which means the check believes a
  // live database is empty — and a live database is the one thing that must
  // never be pushed.
  const rows = await tx.$queryRaw`
    SELECT 1
      FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = ${BASE_TABLE}
     LIMIT 1
  `;
  return rows.length > 0;
}
