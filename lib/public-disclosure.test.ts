/**
 * The public surface must not publish the inside of the platform.
 *
 * WHY THIS FILE EXISTS
 *
 * The marketing site once rendered three things that were read out of the
 * repository at build time: the API surface from the route registry, the
 * data model from the Prisma schema, and the configuration from the example
 * environment file. All three were published to every visitor.
 *
 * They are not innocent:
 *
 *   - the names of the environment variables are the names of the secrets,
 *     and a list of secret names is a list of targets,
 *   - the data model says which table holds a PIN, a token or a session,
 *   - an access-classified endpoint list is a map of what to call.
 *
 * None of it helps somebody decide whether to buy the product, and all of it
 * helps somebody decide what to try. So it is gone.
 *
 * And gone means gone: the pages are edited by hand now, and a hand edit
 * does not fail the build when it reintroduces something. THIS file is what
 * fails the build.
 *
 * The checks below are deliberately structural rather than editorial. They do
 * not care whether a sentence reads well; they care whether a page contains a
 * secret name, a table name, a build-time file read, or a phrase that
 * describes a way around the controls. A copy edit that reintroduces any of
 * those is rejected with a line number.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();

/**
 * The pages a visitor can reach without signing in.
 *
 * The operator console and the customer portal are behind a session, so they
 * are not here. A page that moves from behind the session to this list
 * inherits every rule below.
 */
const PUBLIC_PAGES = [
  "src/app/page.tsx",
  "src/app/about/page.tsx",
  "src/app/platform/page.tsx",
  "src/app/integrations/page.tsx",
  "src/app/security/page.tsx",
  "src/app/pricing/page.tsx",
  "src/app/docs/page.tsx",
  "src/app/contact/page.tsx",
  "src/app/sign-up/page.tsx",
  "src/app/sign-in/page.tsx",
  "src/app/account/page.tsx",
  "src/components/site.tsx",
  "src/components/site-auth.tsx",
];

/**
 * Endpoints that a public page may name, because the page is the thing that
 * calls them. The signup form posts to its own action, and a reader can see
 * that in the markup whatever we do about it.
 */
const ALLOWED_API_PATHS = new Set(["/api/auth/register"]);

/**
 * Phrases that describe a way around a control, or an internal identifier.
 *
 * Each one is here because it was on a public page at some point. They are
 * not stylistic choices; they are the difference between a security page and
 * a hint.
 */
const BANNED_PHRASES: { phrase: string; why: string }[] = [
  { phrase: "SECURITY DEFINER", why: "names a way around row-level security" },
  { phrase: "Owner roles bypass", why: "names a way around row-level security" },
  { phrase: "bypass row-level security", why: "names a way around row-level security" },
  { phrase: "assert_entry_balanced", why: "an internal function name" },
  { phrase: "journal_lines", why: "an internal table name" },
  { phrase: "radcheck", why: "an internal table name" },
  { phrase: "arrears_notice", why: "an internal template name" },
  { phrase: "app_user", why: "an internal database role name" },
  { phrase: "demo-isp", why: "the seeded tenant slug, next to a known password" },
  { phrase: "demo1234", why: "the seeded password" },
  { phrase: "the tenants table", why: "the table the customer reads from" },
  { phrase: "readFileSync", why: "a build-time read of a repository file" },
  { phrase: "readFile(", why: "a build-time read of a repository file" },
  { phrase: "process.cwd()", why: "a build-time read of a repository file" },
  { phrase: "row-level security policies", why: "sizes the policy surface" },
  { phrase: "it is not yet shipped", why: "an unpatched gap, itemised" },
  { phrase: "and not shipped", why: "an unpatched gap, itemised" },
  { phrase: "and are not done", why: "an unpatched gap, itemised" },
  { phrase: "on the list and", why: "an unpatched gap, itemised" },
];

/**
 * Table names that cannot be mistaken for an English word.
 *
 * "customers", "invoices" and "plans" are ordinary words that appear in
 * marketing copy legitimately, so banning them would be banning the English
 * language. These are the ones that only ever appear as identifiers.
 */
const IDENTIFYING_TABLE_NAMES = [
  "ledger_accounts",
  "journal_entries",
  "payment_intents",
  "payment_events",
  "nas_devices",
  "usage_rollups",
  "job_queue",
  "fiscal_periods",
  "staff_users",
  "ip_pools",
  "etims_configs",
  "portal_sessions",
  "portal_otps",
  "radius_provisions",
  "password_reset_tokens",
  "network_session_logs",
];

function read(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), "utf8");
}

/**
 * Remove the environment-variable checks before searching.
 *
 * A page that asks whether a key is present has to name the key. That is not
 * a disclosure — the expression collapses to a boolean before it reaches the
 * browser, and the name never appears in the output. What IS a disclosure is
 * the name appearing in a string, where it gets rendered.
 */
function withoutEnvExpressions(source: string): string {
  return source.replace(/process\.env\.[A-Z0-9_]+/g, "ENV");
}

/** The variable names the example environment file declares, set or not. */
function environmentVariableNames(): string[] {
  const source = read(".env.example");
  const names = new Set<string>();

  for (const line of source.split("\n")) {
    // Both `NAME=` and the commented-out `# NAME=` lines. A commented
    // variable is one keystroke away from being a real one, and publishing
    // it does not care whether it is active.
    const match = /^#?\s*([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    if (match) names.add(match[1]!);
  }

  return [...names];
}

/** The API paths the route registry declares. */
function apiPaths(): string[] {
  const source = read("src/lib/routes.ts");
  return [...source.matchAll(/path:\s*"\/api\/[^"]*"/g)].map((m) =>
    m[0].replace(/path:\s*"/, "").replace(/"$/, ""),
  );
}

describe("the public surface does not publish the platform's internals", () => {
  it("no public page reads a repository file at build time", () => {
    const offenders: string[] = [];

    for (const page of PUBLIC_PAGES) {
      const content = read(page);
      for (const marker of ["readFileSync", "readFile(", "process.cwd()"]) {
        if (content.includes(marker)) {
          const line = content.slice(0, content.indexOf(marker)).split("\n").length;
          offenders.push(`${page}:${line} — ${marker}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it("no public page names a secret", () => {
    const offenders: string[] = [];

    for (const page of PUBLIC_PAGES) {
      const content = withoutEnvExpressions(read(page));
      for (const name of environmentVariableNames()) {
        if (content.includes(name)) {
          const line = content.slice(0, content.indexOf(name)).split("\n").length;
          offenders.push(`${page}:${line} — ${name}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it("no public page names an internal table", () => {
    const offenders: string[] = [];

    for (const page of PUBLIC_PAGES) {
      const content = read(page);
      for (const table of IDENTIFYING_TABLE_NAMES) {
        if (content.includes(table)) {
          const line = content.slice(0, content.indexOf(table)).split("\n").length;
          offenders.push(`${page}:${line} — ${table}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it("no public page describes a way around a control", () => {
    const offenders: string[] = [];

    for (const page of PUBLIC_PAGES) {
      const content = read(page);
      for (const { phrase, why } of BANNED_PHRASES) {
        if (content.includes(phrase)) {
          const line = content.slice(0, content.indexOf(phrase)).split("\n").length;
          offenders.push(`${page}:${line} — "${phrase}" (${why})`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it("no public page publishes the API surface", () => {
    const offenders: string[] = [];

    for (const page of PUBLIC_PAGES) {
      const content = read(page);
      for (const path of apiPaths()) {
        if (ALLOWED_API_PATHS.has(path)) continue;
        if (content.includes(path)) {
          const line = content.slice(0, content.indexOf(path)).split("\n").length;
          offenders.push(`${page}:${line} — ${path}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it("the documentation page is written by hand, not generated", () => {
    // The point of the check above is that it cannot be bypassed by editing
    // the source of the disclosure. This one guards the mechanism itself: if
    // somebody reintroduces a generator, the page stops being a page and
    // becomes a mirror of the repository.
    const docs = read("src/app/docs/page.tsx");
    expect(docs).not.toMatch(/from "node:fs"/);
    expect(docs).not.toMatch(/API_ROUTES/);
  });
});
