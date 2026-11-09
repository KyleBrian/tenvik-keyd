/**
 * The site does not advertise the internals.
 *
 * WHY THIS TEST EXISTS
 *
 * The home page used to carry a band of four numbers — the count of tests,
 * of tables, of API routes and of migrations — and the About page carried a
 * paragraph about the verification suite. They were true, and they were
 * aimed at the wrong reader.
 *
 * A prospect is not deciding whether to buy on a count of the test suite.
 * "747 tests, all passing" reads as a developer showing off, and a page
 * that leads with it has confused the person it is trying to convince. It
 * also tells a competitor exactly how big the codebase is, which is a thing
 * nobody hands over for free.
 *
 * So the numbers are off the site, and this test is what stops them coming
 * back.
 *
 * WHAT IS NOT IN QUESTION
 *
 * The test suite itself. It is not weakened, trimmed or made optional by
 * this file — it is simply not advertised. And the security page still says
 * how isolation is enforced, because that page exists precisely for the
 * technical evaluator and the mechanism is the answer to the question they
 * came with. This test is about counting things on a marketing page.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..");

/** The pages a reader lands on. */
const MARKETING_PAGES = [
  "app/page.tsx",
  "app/about/page.tsx",
  "app/pricing/page.tsx",
  "app/integrations/page.tsx",
  "app/docs/page.tsx",
  "app/contact/page.tsx",
  "app/platform/page.tsx",
  "app/security/page.tsx",
];

function read(relative: string): string {
  return readFileSync(join(ROOT, relative), "utf8");
}

/**
 * The source with its comments removed.
 *
 * A comment is not shown to a reader, so it is not advertising. The rule is
 * about the page, not about the file — and a page whose source explains
 * where a number went should not be failed for having explained it.
 */
function visible(source: string): string {
  return source
    // Block comments, including the JSX flavour.
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    // Line comments, but not the `//` in a URL.
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1 ");
}

describe("the site does not advertise the internals", () => {
  it("no page quotes a count of the codebase", () => {
    // "755 tests", "55 tables", "75 API routes", "22 migrations" — a number
    // next to the name of something in the repository.
    const counts = [
      /\b\d+\s+tests\b/i,
      /\b\d+\s+tables\b/i,
      /\b\d+\s+API routes\b/i,
      /\b\d+\s+migrations\b/i,
      /\b\d+\s+endpoints\b/i,
      /\b\d+\s+test files\b/i,
    ];

    for (const page of MARKETING_PAGES) {
      const source = visible(read(page));
      for (const pattern of counts) {
        expect(
          source.match(pattern),
          `${page} quotes a count of the codebase: ${pattern}`,
        ).toBeNull();
      }
    }
  });

  it("no page talks about the test suite as a selling point", () => {
    const phrases = [
      /verification suite/i,
      /test suite/i,
      /tests? (all )?passing/i,
      /against a real (database|Postgres)/i,
    ];

    for (const page of MARKETING_PAGES) {
      const source = visible(read(page));
      for (const phrase of phrases) {
        expect(
          source.match(phrase),
          `${page} advertises the test suite: ${phrase}`,
        ).toBeNull();
      }
    }
  });

  it("the About page talks about what the software does", () => {
    const about = visible(read("app/about/page.tsx"));
    // It still has to answer the question, in the reader's terms.
    expect(about).toContain("ledger");
    expect(about).toContain("refused by the database");
  });
});
