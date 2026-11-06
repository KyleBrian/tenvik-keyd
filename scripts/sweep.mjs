/**
 * The route sweep.
 *
 * Every page and every API endpoint in the registry, requested once, with
 * the operator signed in. The output is the two things that ruin a
 * product quietly: a 500 on a page somebody opens, and a page that takes
 * so long to come back that the operator gives up.
 *
 *   node scripts/sweep.mjs
 *
 * The thresholds are deliberately unkind. A page that takes more than two
 * seconds to render is a page an operator will stop using, and a page
 * that takes more than five seconds is a page that looks broken.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

const B = process.env.SWEEP_BASE_URL ?? "http://127.0.0.1:3000";
const EMAIL = process.env.SWEEP_EMAIL ?? "admin@demo.co.ke";
const PASSWORD = process.env.SWEEP_PASSWORD ?? "demo1234";

const SLOW_PAGE_MS = 2000;
const SLOW_API_MS = 1200;

let cookie = "";

async function call(path, options = {}) {
  const started = Date.now();
  try {
    const res = await fetch(B + path, {
      ...options,
      redirect: "manual",
      headers: { ...(options.headers ?? {}), ...(cookie ? { cookie } : {}) },
    });
    const ms = Date.now() - started;
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const pair = c.split(";")[0];
      if (pair.includes("=")) cookie = cookie ? `${cookie}; ${pair}` : pair;
    }
    // Drain the body so the connection can be reused.
    await res.text().catch(() => "");
    return { status: res.status, ms };
  } catch (error) {
    return {
      status: 0,
      ms: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

// --- sign in ---------------------------------------------------------------
{
  const body = new URLSearchParams({ email: EMAIL, password: PASSWORD });
  const res = await fetch(B + "/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    redirect: "manual",
  });
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const pair = c.split(";")[0];
    if (pair.includes("=")) cookie = cookie ? `${cookie}; ${pair}` : pair;
  }
  if (!cookie) {
    console.error("Could not sign in. Nothing was swept.");
    process.exit(1);
  }
}

// --- the registry ----------------------------------------------------------
const routesSource = readFileSync(
  join(process.cwd(), "lib", "routes.ts"),
  "utf8",
);

const entries = [];
const block = /\{\s*path:\s*"([^"]+)"[\s\S]*?\}/g;
let match;
while ((match = block.exec(routesSource)) !== null) {
  const path = match[1];
  const chunk = match[0];
  const access = /access:\s*"([^"]+)"/.exec(chunk)?.[1] ?? "public";
  const dynamic = /dynamic:\s*true/.test(chunk);
  entries.push({ path, access, dynamic });
}

const pages = entries.filter(
  (e) => e.path.startsWith("/dashboard") || e.access === "public",
);
const apis = entries.filter((e) => e.path.startsWith("/api"));

const failures = [];
const slow = [];

// --- the pages -------------------------------------------------------------
for (const entry of pages) {
  if (entry.dynamic) continue;
  if (entry.path === "/login" || entry.path === "/sign-up") continue;
  const result = await call(entry.path);
  const label = entry.path;
  if (result.status >= 500 || result.status === 0) {
    failures.push({ label, ...result });
    console.log(`  FAIL  ${label} -> ${result.status} (${result.ms}ms)`);
  } else if (result.status >= 400 && result.access !== "public") {
    console.log(`  ${result.status}  ${label} (${result.ms}ms)`);
  } else if (result.ms > SLOW_PAGE_MS) {
    slow.push({ label, ...result });
    console.log(`  SLOW  ${label} -> ${result.status} (${result.ms}ms)`);
  } else {
    console.log(`  ok    ${label} -> ${result.status} (${result.ms}ms)`);
  }
}

// --- the API ---------------------------------------------------------------
for (const entry of apis) {
  if (entry.dynamic) continue;
  const result = await call(entry.path);
  const label = entry.path;
  if (result.status >= 500 || result.status === 0) {
    failures.push({ label, ...result });
    console.log(`  FAIL  ${label} -> ${result.status} (${result.ms}ms)`);
  } else if (result.ms > SLOW_API_MS) {
    slow.push({ label, ...result });
    console.log(`  SLOW  ${label} -> ${result.status} (${result.ms}ms)`);
  } else {
    console.log(`  ok    ${label} -> ${result.status} (${result.ms}ms)`);
  }
}

console.log(
  `\n${pages.length} pages and ${apis.length} endpoints swept. ` +
    `${failures.length} failed, ${slow.length} slow.`,
);
if (failures.length) {
  console.log("\nFailed:");
  for (const f of failures) {
    console.log(`  ${f.label} -> ${f.status} ${f.error ?? ""}`);
  }
}
process.exit(failures.length ? 1 : 0);
