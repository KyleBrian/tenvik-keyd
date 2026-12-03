import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import test from "node:test";
import { migrationSqlWithLedger, SCHEMA_PATH } from "./migrations.mjs";

test("migration and ledger update are included in the same SQL script", () => {
  const directory = mkdtempSync(join(tmpdir(), "tenvik-migration-"));
  try {
    const path = join(directory, "migration.sql");
    const migration = "CREATE TABLE example (id integer);";
    writeFileSync(path, migration);
    const sql = migrationSqlWithLedger({
      path,
      name: "0042_operator's_table.sql",
      checksum: "abc123",
    });
    assert.ok(sql.startsWith(`BEGIN;\n${migration}`));
    assert.ok(sql.endsWith("\nCOMMIT;\n"));
    assert.match(sql, /INSERT INTO tenvik_migrations\.applied_migrations/);
    assert.match(sql, /VALUES \('0042_operator''s_table\.sql', 'abc123'\)/);
    assert.match(sql, /ON CONFLICT \(filename\) DO UPDATE/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("failed migration rolls back its schema changes and ledger row together", {
  skip: !process.env.POSTGRES_PRISMA_URL && !process.env.DATABASE_URL,
}, async (t) => {
  const databaseUrl = process.env.POSTGRES_PRISMA_URL || process.env.DATABASE_URL;
  const prisma = new PrismaClient();
  const suffix = randomUUID().replaceAll("-", "");
  const tableName = `migration_atomicity_${suffix}`;
  const filename = `test_${suffix}.sql`;
  const directory = mkdtempSync(join(tmpdir(), "tenvik-migration-"));
  const path = join(directory, filename);

  try {
    await prisma.$connect();
    const ledger = await prisma.$queryRaw`
      SELECT to_regclass('tenvik_migrations.applied_migrations')::text IS NOT NULL AS ready
    `;
    if (!ledger[0]?.ready) {
      t.skip("migration ledger is not available in this database");
      return;
    }

    writeFileSync(
      path,
      `CREATE TABLE public."${tableName}" (id integer);\nSELECT 1 / 0;`,
    );
    const sql = migrationSqlWithLedger({
      path,
      name: filename,
      checksum: suffix,
    });
    const packageJson = JSON.parse(
      readFileSync(join(process.cwd(), "node_modules", "prisma", "package.json"), "utf8"),
    );
    const entry = typeof packageJson.bin === "string"
      ? packageJson.bin
      : packageJson.bin.prisma;
    const result = spawnSync(
      process.execPath,
      [join(process.cwd(), "node_modules", "prisma", entry), "db", "execute", "--stdin", "--schema", SCHEMA_PATH],
      {
        input: sql,
        encoding: "utf8",
        env: {
          ...process.env,
          POSTGRES_PRISMA_URL: databaseUrl,
          DATABASE_URL: databaseUrl,
        },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );

    assert.equal(result.error, undefined, result.error?.message);
    assert.notEqual(result.status, 0, "the deliberately failing migration must fail");

    const table = await prisma.$queryRaw`
      SELECT to_regclass(${`public.${tableName}`})::text AS name
    `;
    const applied = await prisma.$queryRaw`
      SELECT filename FROM tenvik_migrations.applied_migrations
       WHERE filename = ${filename}
    `;
    assert.equal(table[0]?.name, null, "the migration DDL must roll back");
    assert.equal(applied.length, 0, "the ledger row must roll back with the DDL");
  } finally {
    await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS public."${tableName}"`).catch(() => {});
    await prisma.$disconnect();
    rmSync(directory, { recursive: true, force: true });
  }
});
