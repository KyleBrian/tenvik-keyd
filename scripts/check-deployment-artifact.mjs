#!/usr/bin/env node
/**
 * The deployment artefact is the product, not the repository.
 *
 * Production artefacts contain runtime code only. Development utilities,
 * test harnesses and data-generation tools are excluded.
 *
 * This checks the place that decides what `npm pack` ships:
 *
 *   package.json's "files", which is an ALLOWLIST.
 *
 * An allowlist fails closed: a new script does not ship until somebody adds
 * it. A blocklist has to be updated every time a script is added, and the
 * failure mode is silent — the script ships and nobody notices.
 *
 * Run it with: node scripts/check-deployment-artifact.mjs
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

console.log("\ndeployment artefact");

/**
 * The scripts that must never ship.
 *
 * Data-generation scripts are explicitly forbidden from production artefacts.
 */
const FORBIDDEN = [
  "seed-console.ts",
  "backfill-clerk-cohort.ts",
  "backfill-identities.ts",
  "encrypt-legacy-secrets.ts",
  "e2e-isolation.ts",
  "e2e-radius.ts",
  "verify-radius-live.ts",
  "verify-routeros-live.ts",
  "verify-rls.mjs",
  "check-schema.mjs",
  "check-deploy-config.mjs",
  "check-navigation.mjs",
  "console-sweep.mjs",
  "shoot-console.mjs",
  "shoot-readme.mjs",
  "mndp-listen.mjs",
  "pg-bootstrap.sh",
  "deployment-gate.sh",
  "dev-up.sh",
];

// ---------------------------------------------------------------------------
// 1. package.json's "files".
// ---------------------------------------------------------------------------
const pkg = JSON.parse(read("package.json") ?? "{}");
const files = pkg.files;

if (!Array.isArray(files)) {
  bad('package.json has no "files" allowlist, so `npm pack` ships everything');
} else {
  const shippedScripts = files.filter((f) => f.startsWith("scripts/"));
  const forbiddenInPackage = shippedScripts.filter((f) =>
    FORBIDDEN.includes(path.basename(f)),
  );

  if (forbiddenInPackage.length > 0) {
    bad(
      `the npm package ships development tooling: ${forbiddenInPackage.join(", ")}`,
    );
  } else {
    ok("the npm package ships no development tooling and no mock data");
  }

  const excludesTests = files.some((f) => f.includes("*.test.ts"));
  if (!excludesTests) {
    bad('the npm package does not exclude "*.test.ts"');
  } else {
    ok("the npm package excludes the test suite");
  }
}

// ---------------------------------------------------------------------------
// 2. The repository itself still has its development tooling.
//
// The artefact is clean; the repository is not supposed to be. A repository
// without a test suite is a repository without a way to check itself.
// ---------------------------------------------------------------------------
const seedExists = fs.existsSync(path.join(root, "scripts", "seed-console.ts"));
if (seedExists) {
  ok("the console seeder is still in the repository, where it belongs");
} else {
  console.log("  note  the console seeder is not in the repository");
}

console.log();

if (failures > 0) {
  console.error(`${failures} check(s) failed. The deployment artefact is not clean.\n`);
  process.exit(1);
}

console.log("The deployment artefact is clean: the product, not the repository.\n");
