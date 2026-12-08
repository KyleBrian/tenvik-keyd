#!/usr/bin/env node
/**
 * Check the deployment configuration before it costs a failed deploy.
 *
 * The Vercel build fails in a confusing way when the project root and the
 * installed dependencies are not in the same directory: the build dies with
 *
 *   Error: Could not find the Next.js package (next/package.json)
 *
 * which says nothing about the setting that actually caused it. This script
 * checks the things that cause it, so the failure happens in a second
 * instead of in a deploy.
 *
 * Run it with: node scripts/check-deploy-config.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;

const ok = (message) => console.log(`  ok    ${message}`);
const bad = (message) => {
  console.log(`  FAIL  ${message}`);
  failures += 1;
};
const read = (relative) => {
  const file = path.join(root, relative);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
};

console.log("\ndeployment configuration");

// 1. One package manager, one lockfile, at the top.
const lockfiles = ["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lock", "bun.lockb"];
const found = lockfiles.filter((name) => fs.existsSync(path.join(root, name)));
if (found.length === 1 && found[0] === "pnpm-lock.yaml") {
  ok("pnpm-lock.yaml is the only lockfile, at the project root");
} else {
  bad(
    found.length === 1
      ? `found ${found[0]}; this project is a pnpm project and needs pnpm-lock.yaml`
      : `expected exactly one lockfile at the project root, found: ${found.join(", ") || "none"}`,
  );
}

// A lockfile below the root is what makes Turbopack pick the wrong
// filesystem root. It is the single most common cause of the
// "Could not find the Next.js package" failure.
function findNestedLockfiles(dir, depth = 0) {
  if (depth > 4) return [];
  const hits = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".next", ".git", ".vercel"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      hits.push(...findNestedLockfiles(full, depth + 1));
    } else if (lockfiles.includes(entry.name)) {
      hits.push(path.relative(root, full));
    }
  }
  return hits;
}
// The desktop package installs on its own, with `--ignore-workspace` and its
// own lockfile, so its lockfile is deliberate and not a second root.
const nested = findNestedLockfiles(root)
  .map((p) => p.replace(/\\/g, "/"))
  .filter((p) => p !== "pnpm-lock.yaml" && p !== "desktop/pnpm-lock.yaml");
if (nested.length === 0) {
  ok("no lockfile below the project root");
} else {
  bad(`lockfile below the project root: ${nested.join(", ")} — Turbopack will infer the wrong filesystem root`);
}

// 2. The package manager version is pinned, so the builder is the same
//    everywhere.
const pkg = JSON.parse(read("package.json") ?? "{}");
if (typeof pkg.packageManager === "string" && pkg.packageManager.startsWith("pnpm@")) {
  ok(`packageManager is pinned to ${pkg.packageManager}`);
} else {
  bad("package.json has no packageManager field; the builder will pick its own pnpm version");
}

// 3. node_modules is hoisted, so node_modules/next is a real directory.
const npmrc = read(".npmrc") ?? "";
if (/^\s*node-linker\s*=\s*hoisted/m.test(npmrc)) {
  ok(".npmrc sets node-linker=hoisted");
} else {
  bad(".npmrc does not set node-linker=hoisted; node_modules/next stays a symlink");
}

// 4. Turbopack's filesystem root is set explicitly instead of guessed.
const nextConfig = read("next.config.ts") ?? read("next.config.js") ?? "";
if (/turbopack\s*:\s*\{[^}]*root\s*:/s.test(nextConfig)) {
  ok("next.config sets turbopack.root explicitly");
} else {
  bad("next.config does not set turbopack.root; Turbopack will guess it from a lockfile");
}
if (/outputFileTracingRoot\s*:/.test(nextConfig)) {
  ok("next.config sets outputFileTracingRoot");
} else {
  bad("next.config does not set outputFileTracingRoot; it can disagree with turbopack.root");
}

// 5. The Vercel project is told what to do.
const vercel = read("vercel.json");
if (vercel) {
  const parsed = JSON.parse(vercel);
  if (parsed.framework === "nextjs") ok("vercel.json declares the nextjs framework");
  else bad("vercel.json does not declare the nextjs framework");
  if (parsed.installCommand) ok(`vercel.json pins the install command: ${parsed.installCommand}`);
  else bad("vercel.json does not pin the install command");
  if (parsed.buildCommand) ok(`vercel.json pins the build command: ${parsed.buildCommand}`);
  else bad("vercel.json does not pin the build command");
} else {
  bad("no vercel.json");
}

// 6. pnpm 10 does not run the install scripts of dependencies unless they
//    are named. Prisma's engine download is one of them, and a build that
//    quietly skips it is a build that fails later for a different reason.
const allowed = pkg.pnpm?.onlyBuiltDependencies;
const needed = ["@prisma/client", "@prisma/engines", "prisma"];
if (Array.isArray(allowed) && needed.every((name) => allowed.includes(name))) {
  ok(`package.json allows the build scripts of ${needed.join(", ")}`);
} else {
  bad(
    `package.json#pnpm.onlyBuiltDependencies is missing ${needed.join(", ")}; pnpm 10 will skip their install scripts`,
  );
}

// 8. The settings that are read from the environment must be documented.
//
//    A setting that the platform reads but .env.example does not name is a
//    setting an operator cannot discover. The invoice then raises at zero
//    VAT and every customer is under-billed by a sixth, with nothing in the
//    logs to say so.
//
//    This checks that every variable the platform reads from the
//    environment is listed in .env.example.
const envUsed = new Set();
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(ts|tsx|mjs)$/.test(entry.name)) {
      const body = fs.readFileSync(full, "utf8");
      for (const match of body.matchAll(/env\.([A-Z][A-Z0-9_]+)/g)) {
        envUsed.add(match[1]);
      }
    }
  }
};
for (const dir of ["lib", "app", "scripts"]) {
  const full = path.join(root, dir);
  if (fs.existsSync(full)) walk(full);
}

const example = read(".env.example") ?? "";
const missing = [...envUsed]
  // Runtime-owned values and values used only by local test tooling have
  // safe defaults and are not deployment configuration.
  //
  // The build metadata is supplied by the platform, the smoke-test and
  // fresh-start values are supplied by whoever runs those tools, and
  // CONSOLE_*/SHOT_OUT belong to the screenshot scripts. None of them is a
  // setting an operator has to fill in.
  .filter((name) => ![
    "NODE_ENV",
    "VERCEL_REGION",
    "VERCEL_ENV",
    "VERCEL_GIT_COMMIT_SHA",
    "GITHUB_SHA",
    "GITHUB_HEAD_REF",
    "NEXT_PUBLIC_BUILD_ID",
    "DIRECT_URL",
    "CONSOLE_URL",
    "CONSOLE_EMAIL",
    "CONSOLE_PASSWORD",
    "ORGANISATION_SLUG",
    "SHOT_OUT",
    "ELECTRON_CDP_URL",
    "ELECTRON_CDP_TIMEOUT_MS",
    "TENVIK_SMOKE_URL",
    "TENVIK_SMOKE_RETRY_PREFIX",
    "FRESH_START_BASE_URL",
    "FRESH_START_ROUTER_HOST",
    "FRESH_START_RADIUS_IP",
  ].includes(name))
  .filter((name) => !example.includes(name))
  .sort();

if (missing.length === 0) {
  ok(
    `every environment variable the platform reads (${envUsed.size}) is documented in .env.example`,
  );
} else {
  bad(
    `${missing.length} environment variable(s) are read by the platform but are not documented in .env.example: ${missing.join(", ")}`,
  );
}

// 9. The tax rate has to be a number, and it has to be a FRACTION.
//
//    A rate of "16" is sixteen hundred percent. A rate of "0.16" is Kenya's
//    VAT. Both parse as numbers, so only a check catches the mistake, and
//    the mistake under-bills every invoice.
const rawVat = (process.env.DEFAULT_VAT_RATE ?? "").trim();
if (rawVat === "") {
  ok("no DEFAULT_VAT_RATE is set, so invoices will be raised at zero VAT (a decision, if it is one)");
} else {
  const parsed = Number.parseFloat(rawVat);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    bad(
      `DEFAULT_VAT_RATE is '${rawVat}'; it must be a fraction between 0 and 1 (Kenya's VAT is 0.16, not 16)`,
    );
  } else {
    ok(`DEFAULT_VAT_RATE is ${parsed}, which is a fraction between 0 and 1`);
  }
}

// 7. Nothing in the repository is a build artefact.
for (const artefact of ["tsconfig.tsbuildinfo", "s2.mjs"]) {
  if (fs.existsSync(path.join(root, artefact))) {
    bad(`${artefact} is committed; it is a local artefact, not source`);
  }
}

console.log(
  failures === 0
    ? "\ndeployment configuration is sound\n"
    : `\n${failures} problem(s) found\n`,
);
process.exit(failures === 0 ? 0 : 1);
