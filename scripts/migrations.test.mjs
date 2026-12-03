import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { migrationSqlWithLedger } from "./migrations.mjs";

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
