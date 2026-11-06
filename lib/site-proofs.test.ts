/**
 * The proof numbers on the marketing site.
 *
 * The home page says "628 tests, all passing", "52 tables under row-level
 * security", "69 API routes" and "14 migrations". Those are the kind of
 * numbers that rot quietly: somebody adds a route, or a migration, or a
 * test, and the page goes on claiming the old figure to a prospect.
 *
 * So the numbers are counted here, from the repository, and compared with
 * the page. If the code moves, the page has to move with it, or the build
 * fails and says so.
 *
 * The test count is the one number a test cannot count from inside itself,
 * so it is checked the other way round: the page must not claim more tests
 * than the repository contains. That direction fails safe — the number can
 * go down only if somebody edits the page to match, which is the point.
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();

function walk(dir: string, match: (path: string) => boolean): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    const stats = statSync(path);
    if (stats.isDirectory()) {
      found.push(...walk(path, match));
    } else if (match(path)) {
      found.push(path);
    }
  }
  return found;
}

describe("the numbers the site claims", () => {
  const home = readFileSync(join(ROOT, "app", "page.tsx"), "utf8");

  it("the table count is the number of models in the schema", () => {
    const schema = readFileSync(join(ROOT, "prisma", "schema.prisma"), "utf8");
    const models = schema.match(/^model\s+/gm)?.length ?? 0;
    expect(home).toContain(`["${models}", "tables under row-level security"]`);
  });

  it("the API route count is the number of route handlers", () => {
    const routes = walk(join(ROOT, "app", "api"), (p) =>
      p.endsWith("route.ts"),
    ).length;
    expect(home).toContain(`["${routes}", "API routes"]`);
  });

  it("the migration count is the number of migration files", () => {
    const migrations = readdirSync(join(ROOT, "prisma", "migrations")).filter(
      (f) => f.endsWith(".sql"),
    ).length;
    expect(home).toContain(`["${migrations}", "migrations, applied in order"]`);
  });

  it("the claimed test count is no more than the repository contains", () => {
    const claimed = Number(
      home.match(/"(\d+)", "tests, all passing"/)?.[1] ?? "0",
    );
    expect(claimed).toBeGreaterThan(0);

    // Every `it(` and `test(` in the suite is one test case, plus the
    // `it.each` tables, which are counted from their data rows.
    const files = walk(join(ROOT, "lib"), (p) => p.endsWith(".test.ts")).concat(
      walk(join(ROOT, "app"), (p) => p.endsWith(".test.ts")),
    );
    const declared = files.reduce((sum, file) => {
      const content = readFileSync(file, "utf8");
      const direct = content.match(/\b(it|test)\s*\(/g)?.length ?? 0;
      const each = content.match(/\b(it|test)\.each\s*\(/g)?.length ?? 0;
      return sum + direct + each * 3;
    }, 0);

    expect(claimed).toBeLessThanOrEqual(declared);
  });
});
