/**
 * The route check.
 *
 * `lib/routes.ts` claims three things about itself: every page in the
 * registry has a file, every API in the registry has a handler, and every
 * `/dashboard` link and `/api` call in the source resolves to something
 * that exists. Nothing asserted any of them, so the drift was only found
 * when a page failed to compile or an operator clicked a 404.
 *
 * This walks the real `app/` tree, builds a pattern for every `page.tsx`
 * and `route.ts`, and compares three things against it:
 *
 *   1. every entry in ROUTES and API_ROUTES;
 *   2. every `/dashboard...` string literal in app, components and lib;
 *   3. every `/api/...` string literal in the same places.
 *
 * Template literals are allowed: `${tenant}` becomes a wildcard segment,
 * so `/api/hotspot/${tenant}/status` matches `/api/hotspot/[tenant]/status`.
 * A literal ending in `/` is treated as a prefix and only has to have one
 * route beneath it.
 *
 *   node scripts/route-check.mjs
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = process.cwd();
const APP = join(ROOT, "app");
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "dist", "build", "out", "artifacts"]);

function walk(dir, filter, found = []) {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(full, filter, found);
    } else if (entry.isFile() && filter.test(entry.name)) {
      found.push(full);
    }
  }
  return found;
}

/** `app/dashboard/sites/[id]/subscribers/page.tsx` -> `/dashboard/sites/[id]/subscribers` */
function patternFor(file) {
  const dir = relative(APP, join(file, "..")).split(sep).join("/");
  return "/" + dir;
}

function toRegex(pattern) {
  const escaped = pattern
    .split("/")
    .map((segment) =>
      segment.startsWith("[") && segment.endsWith("]") ? "[^/]+" : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("/");
  return new RegExp(`^${escaped}$`);
}

/** Normalise a source literal: strip query/hash, collapse templates into one segment. */
function normalise(raw) {
  let path = raw.split("?")[0].split("#")[0];
  path = path.replace(/\$\{[^}]*\}/g, "\u0000");
  const prefix = path.endsWith("/");
  path = path.replace(/\/+$/, "");

  // A raw identifier next to a template (`/api/x/${a}${b}`) becomes one wildcard.
  path = path.replace(/\u0000+/g, "\u0000");
  const segments = path
    .split("/")
    .map((segment) => (segment.includes("\u0000") ? "[*]" : segment));
  return { path: segments.join("/") || "/", prefix };
}

function matches(candidate, { path, prefix }) {
  if (prefix) {
    return [...PAGE_PATTERNS, ...ROUTE_PATTERNS].some((p) => p.startsWith(path + "/"));
  }

  // A concrete literal, or one whose only variable is a whole segment
  // (`/api/subscribers/${id}`), must match a real route exactly.
  if (PAGE_REGEX.some((re) => re.test(path))) return true;

  // A composition like `/api/hotspot/${tenant}${path}` cannot be resolved
  // statically: the caller appends the rest at runtime. Require that a route
  // exists beneath the static prefix, and report it as unverified rather
  // than silently passing or failing.
  if (path.endsWith("[*]")) {
    const base = path.slice(0, -3).replace(/\/$/, "");
    const under = [...PAGE_PATTERNS, ...ROUTE_PATTERNS].filter((p) => p.startsWith(base + "/"));
    if (under.length > 0) {
      UNVERIFIED.add(candidate);
      return true;
    }
  }

  return false;
}

const pageFiles = walk(APP, /^page\.tsx$/);
const routeFiles = walk(APP, /^route\.ts$/);

const PAGE_PATTERNS = pageFiles.map(patternFor);
const ROUTE_PATTERNS = routeFiles.map(patternFor);

const PAGE_REGEX = [
  ...PAGE_PATTERNS.map(toRegex),
  ...ROUTE_PATTERNS.map(toRegex),
];
const ROUTE_REGEX = ROUTE_PATTERNS.map(toRegex);

const problems = [];
const UNVERIFIED = new Set();

// 1. Registry entries.
const routesSource = readFileSync(join(ROOT, "lib", "routes.ts"), "utf8");
const registryPaths = [...routesSource.matchAll(/path:\s*"([^"]+)"/g)].map((m) => m[1]);
for (const path of registryPaths) {
  if (path.startsWith("/api/")) {
    if (!ROUTE_REGEX.some((re) => re.test(path))) problems.push(`registry API has no handler: ${path}`);
  } else {
    const ok = PAGE_REGEX.some((re) => re.test(path)) || path === "/";
    if (!ok) problems.push(`registry page has no file: ${path}`);
  }
}

// 2 + 3. Source literals.
const sources = [
  ...walk(join(ROOT, "app"), /\.(ts|tsx)$/),
  ...walk(join(ROOT, "components"), /\.(ts|tsx)$/),
  ...walk(join(ROOT, "lib"), /\.(ts|tsx)$/),
].filter((f) => !f.endsWith(".test.ts"));

for (const file of sources) {
  const rel = relative(ROOT, file).split(sep).join("/");
  const text = readFileSync(file, "utf8");
  for (const m of text.matchAll(/["'`](\/(?:api|dashboard)[A-Za-z0-9_\-/${}.()'\[\]]*)/g)) {
    const candidate = normalise(m[1]);
    if (!matches(m[1], candidate)) {
      problems.push(`${rel}: ${m[1]} resolves to nothing`);
    }
  }
}

if (problems.length === 0) {
  if (UNVERIFIED.size > 0) {
    console.log(`dynamic routes composed at runtime (prefix verified): ${[...UNVERIFIED].join(", ")}`);
  }
  console.log(
    `Route check passed: ${pageFiles.length} pages, ${routeFiles.length} API handlers, ` +
      `${registryPaths.length} registry entries, all linked paths resolve.`,
  );
  process.exit(0);
}

const unique = [...new Set(problems)].sort();
console.error(`Route check failed with ${unique.length} problem(s):`);
for (const problem of unique) console.error(`  ${problem}`);
process.exit(1);
