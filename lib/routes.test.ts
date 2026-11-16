/**
 * Route and link integrity test.
 *
 * This is the structural fix for the previous build's core problem: pages
 * that existed but led nowhere, and navigation that pointed at screens which
 * were not implemented.
 *
 * The checks:
 *   1. Every route in the registry has a corresponding file on disk.
 *   2. Every href in the codebase resolves to a registered route.
 *   3. Every API route in the registry has a route handler.
 *   4. The registry contains no duplicate paths.
 *   5. Every registry route is reachable from the navigation or is explicitly
 *      marked hidden.
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { ROUTES, API_ROUTES, ALL_ROUTES, matchRoute, navFor } from "../lib/routes";

const APP_DIR = join(process.cwd(), "app");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walk(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

/** Turn a file path under app into a route path. */
function fileToRoute(file: string): string {
  let rel = relative(APP_DIR, file).replace(/\\/g, "/");
  rel = rel.replace(/\/page\.(tsx|ts|jsx|js)$/, "").replace(/\/route\.(ts|js)$/, "");
  rel = rel.replace(/\/(layout|loading|error|not-found|template)\.(tsx|ts)$/, "");
  rel = rel.replace(/\[\.\.\.[^\]]+\]/g, "*");
  if (rel === "index" || rel === "page.tsx" || rel === "") return "/";
  const route = `/${rel}`;
  return route.replace(/\/\*$/, "") || "/";
}

/**
 * Paths on disk are compared as POSIX paths, always.
 *
 * WHY THIS EXISTS
 *
 * `join()` and `readdirSync()` return the platform's separator, so on
 * Windows `walk()` produced `C:\...\app\api\health\route.ts`. The filters
 * below then asked for `/route.ts` — with a forward slash — and matched
 * nothing, because there is no forward slash anywhere in that string.
 *
 * One missing `.replace()` therefore did two very different things:
 *
 *   * "every registered API endpoint has a route handler" FAILED and named
 *     all sixty endpoints as missing, which reads as a catalogue of
 *     unimplemented work and sent the reader looking at `app/api` rather
 *     than at the regex.
 *   * "no page file exists that is absent from the registry" PASSED. It
 *     compares against a set that was empty, and an empty set contains no
 *     unregistered pages. It asserted nothing at all — the failure mode
 *     that matters, because a green test is the one nobody re-reads.
 *
 * Normalising once, here, fixes both. The guard at the end of the block
 * makes the second failure impossible to reintroduce silently: a test that
 * walks no files is now a failed test, not a passing one.
 */
function toPosix(file: string): string {
  return file.replace(/\\/g, "/");
}

const allFiles = walk(APP_DIR);
const pageFiles = allFiles.filter((f) => /\/page\.(tsx|ts)$/.test(toPosix(f)));
const routeFiles = allFiles.filter((f) => /\/route\.(ts|js)$/.test(toPosix(f)));

const existingPageRoutes = new Set(pageFiles.map(fileToRoute));
const existingApiRoutes = new Set(routeFiles.map(fileToRoute));

/**
 * The counts, asserted before anything trusts the sets they produce.
 *
 * A structural test is only as good as the list it walks. If `walk()` or a
 * filter changes and starts returning nothing, every downstream assertion
 * passes vacuously — which is exactly how the Windows bug above hid. These
 * numbers are a floor, not a target: they only have to be small enough not
 * to break when files are merged and large enough to prove the walk ran.
 */
const discovered = { pages: pageFiles.length, handlers: routeFiles.length };

describe("route registry integrity", () => {
  it("found the application tree before asserting anything about it", () => {
    // The guard. Every other test in this file is an assertion over one of
    // these sets, so an empty set turns the whole file into a no-op that
    // reports success.
    expect(discovered.pages).toBeGreaterThan(20);
    expect(discovered.handlers).toBeGreaterThan(20);
    expect(existingApiRoutes.size).toBe(routeFiles.length);
    expect(existingPageRoutes.size).toBe(pageFiles.length);
  });

  it("has no duplicate paths", () => {
    const seen = new Set<string>();
    const dupes: string[] = [];
    for (const r of ALL_ROUTES) {
      if (seen.has(r.path)) dupes.push(r.path);
      seen.add(r.path);
    }
    expect(dupes).toEqual([]);
  });

  it("every registered page has a file on disk", () => {
    const missing: string[] = [];
    for (const r of ROUTES) {
      // The route path maps directly to a directory under app, including
      // the literal [id] segment for dynamic routes.
      const dir = join(APP_DIR, r.path);
      const exists = statSync(dir, { throwIfNoEntry: false });
      if (!exists?.isDirectory()) missing.push(r.path);
    }
    expect(missing).toEqual([]);
  });

  it("every registered API endpoint has a route handler", () => {
    // The handler FILE, not merely the directory.
    //
    // A directory with no route.ts in it is a route that 404s, and a
    // directory check alone would pass it. Matching against the handlers
    // that are actually on disk asks the harder question: is there a file
    // that will answer this path?
    const missing = API_ROUTES.filter((r) => !existingApiRoutes.has(r.path)).map(
      (r) => r.path,
    );
    expect(missing).toEqual([]);
  });

  it("no page file exists that is absent from the registry", () => {
    const registered = new Set(ROUTES.map((r) => r.path));
    const unregistered = [...existingPageRoutes].filter(
      (p) => !registered.has(p) && !p.startsWith("/api"),
    );
    // The root layout and portal pages must be declared too.
    expect(unregistered).toEqual([]);
  });

  it("every link in the codebase resolves to a registered route", () => {
    const broken: string[] = [];
    const hrefPattern = /href=["'`]([^"'`]+)["'`]/g;

    for (const file of allFiles) {
      if (!/\.(tsx|ts)$/.test(file)) continue;
      const content = readFileSync(file, "utf8");

      for (const match of content.matchAll(hrefPattern)) {
        const href = match[1]!;
        // Skip external links, anchors, and non-route URLs.
        if (
          href.startsWith("http") ||
          href.startsWith("#") ||
          href.startsWith("mailto:") ||
          href.startsWith("/api/") === false && href.includes(".")
        ) {
          continue;
        }
        if (!href.startsWith("/")) continue;

        const route = matchRoute(href);
        if (!route) broken.push(`${relative(process.cwd(), file)} -> ${href}`);
      }
    }

    expect(broken).toEqual([]);
  });

  it("every visible page is reachable from the navigation", () => {
    const navPaths = new Set(
      ["admin", "manager", "technician", "accountant", "viewer"].flatMap(
        (role) => navFor(role as never).flatMap((g) => g.items.map((i) => i.path)),
      ),
    );

    const orphans = ROUTES.filter(
      (r) => !r.hidden && r.access !== "public" && !navPaths.has(r.path),
    );
    expect(orphans).toEqual([]);
  });

  it("the admin role can see every grouped page", () => {
    const adminPaths = new Set(
      navFor("admin").flatMap((g) => g.items.map((i) => i.path)),
    );
    const grouped = ROUTES.filter(
      (r) => !r.hidden && r.group && r.access !== "public",
    );
    const missing = grouped.filter((r) => !adminPaths.has(r.path));
    expect(missing).toEqual([]);
  });

  it("public routes are never shown in the staff navigation", () => {
    for (const role of ["admin", "viewer", "technician"] as const) {
      const paths = navFor(role).flatMap((g) => g.items.map((i) => i.path));
      expect(paths).not.toContain("/login");
      expect(paths).not.toContain("/");
    }
  });
});
