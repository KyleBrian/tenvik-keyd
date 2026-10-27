/**
 * Copy lint for the marketing site.
 *
 * The tenvik-voice skill lists the claims Tenvik is not allowed to make.
 * A skill is advice; a skill that nothing enforces is advice that decays
 * the first time somebody is in a hurry.
 *
 * So the banned language is a test. If somebody adds "enterprise-grade" or
 * "99.99% uptime" to a page, the build fails and says which page and which
 * word.
 *
 * The list is deliberately narrow. It bans claims that are either false,
 * unfalsifiable, or a substitute for saying something specific. It does not
 * ban ordinary English.
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const APP_DIR = join(process.cwd(), "src", "app");

/** The pages that carry marketing copy. */
const MARKETING_PAGES = [
  "page.tsx",
  "platform/page.tsx",
  "integrations/page.tsx",
  "security/page.tsx",
  "pricing/page.tsx",
  "about/page.tsx",
  "docs/page.tsx",
  "contact/page.tsx",
];

/**
 * Banned phrases, and why.
 *
 * `revenue` is deliberately absent: it is a legitimate word for a ledger
 * account name, and the voice rule is about not using it as a substitute for
 * the operator's income in prose.
 */
const BANNED: { phrase: string; why: string }[] = [
  { phrase: "enterprise-grade", why: "says nothing" },
  { phrase: "enterprise grade", why: "says nothing" },
  { phrase: "bank-grade", why: "meaningless" },
  { phrase: "world-class", why: "unfalsifiable" },
  { phrase: "best-in-class", why: "unfalsifiable" },
  { phrase: "cutting-edge", why: "unfalsifiable" },
  { phrase: "game-chang", why: "unfalsifiable" },
  { phrase: "revolutionary", why: "unfalsifiable" },
  { phrase: "next-generation", why: "unfalsifiable" },
  { phrase: "seamless", why: "empty" },
  { phrase: "effortless", why: "empty" },
  { phrase: "AI-powered", why: "Tenvik is not an AI product" },
  { phrase: "uptime", why: "we have never measured it" },
  { phrase: "trusted by", why: "there are no customers to name" },
  { phrase: "founded in", why: "there is no history to claim" },
  { phrase: "industry-leading", why: "unfalsifiable" },
  { phrase: "mission-critical", why: "says nothing" },
  { phrase: "lorem ipsum", why: "placeholder copy" },
  { phrase: "TODO", why: "unfinished copy" },
];

function read(file: string): string {
  return readFileSync(join(APP_DIR, file), "utf8");
}

/**
 * Remove every brace-balanced expression from a source file.
 *
 * A regex cannot do this, because JSX expressions nest: `{index && (
 * <div>{entry.label}</div> )}` has a brace inside a brace, and the simple
 * pattern stops at the inner one. This walks the source with a depth
 * counter instead.
 */
function stripExpressions(source: string): string {
  let out = "";
  let depth = 0;
  for (const character of source) {
    if (character === "{") {
      depth++;
      continue;
    }
    if (character === "}") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth === 0) out += character;
  }
  return out;
}

describe("marketing copy", () => {
  it("every marketing page exists", () => {
    const missing = MARKETING_PAGES.filter(
      (page) => !statSync(join(APP_DIR, page), { throwIfNoEntry: false })?.isFile(),
    );
    expect(missing).toEqual([]);
  });

  it("uses no banned claim", () => {
    const offenders: string[] = [];

    for (const page of MARKETING_PAGES) {
      const content = read(page);
      for (const { phrase, why } of BANNED) {
        const index = content.toLowerCase().indexOf(phrase.toLowerCase());
        if (index !== -1) {
          const line = content.slice(0, index).split("\n").length;
          offenders.push(
            `${page}:${line} — "${phrase}" (${why})`,
          );
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it("gives every marketing page its own title and description", () => {
    const offenders: string[] = [];

    for (const page of MARKETING_PAGES) {
      const content = read(page);
      if (!content.includes("export const metadata")) {
        offenders.push(`${page} — no metadata export`);
        continue;
      }
      const title = /title:\s*"([^"]+)"/.exec(content)?.[1] ?? "";
      const description = /description:\s*"([^"]+)"/.exec(content)?.[1] ?? "";

      if (!title.trim()) offenders.push(`${page} — no title`);
      if (description.trim().length < 40) {
        offenders.push(`${page} — description is too short to be useful`);
      }
    }

    expect(offenders).toEqual([]);
  });

  it("does not leave a page without a heading", () => {
    const offenders: string[] = [];

    for (const page of MARKETING_PAGES) {
      const content = read(page);
      // Inner pages render their heading through the shared PageHero
      // component, so either is a heading.
      const hasHeading = /<h1/.test(content) || /<PageHero/.test(content);
      if (!hasHeading) offenders.push(`${page} — no h1`);
    }

    expect(offenders).toEqual([]);
  });

  it("keeps the site component kit free of hardcoded counters", () => {
    /**
     * Only visible text is inspected. Tailwind arbitrary values carry
     * numbers too — `text-[19px]` is a size, not a claim — and so do the
     * expressions inside braces. Both are removed first.
     */
    const kit = readFileSync(
      join(process.cwd(), "src", "components", "site.tsx"),
      "utf8",
    );
    const withoutExpressions = stripExpressions(kit);
    const visibleText = [...withoutExpressions.matchAll(/>([^<>]+)</g)]
      .map((m) => m[1]!)
      .join(" ");
    const numbers = visibleText.match(/\d+/g) ?? [];
    expect(numbers).toEqual([]);
  });
});

describe("site structure", () => {
  it("every marketing page is registered as a public route", () => {
    const registry = readFileSync(
      join(process.cwd(), "src", "lib", "routes.ts"),
      "utf8",
    );
    const offenders: string[] = [];

    for (const page of MARKETING_PAGES) {
      const path = "/" + page.replace(/\/page\.tsx$/, "").replace(/^page\.tsx$/, "");
      const route = path === "/" ? "/" : path;
      if (!registry.includes(`path: "${route}"`)) {
        offenders.push(`${route} is not in the route registry`);
      }
    }

    expect(offenders).toEqual([]);
  });

  it("the site kit is the only place that defines the navigation", () => {
    const offenders: string[] = [];

    for (const page of MARKETING_PAGES) {
      const content = read(page);
      // A hand-rolled nav list in a page is how two navigations drift apart.
      const navLists = content.match(/const\s+NAV\b/g) ?? [];
      if (navLists.length > 0) {
        offenders.push(`${relative(process.cwd(), join(APP_DIR, page))} — defines its own NAV`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
