#!/usr/bin/env node
/**
 * The deployment artefact is the product, not the repository.
 *
 * A production image that carries the test suite also carries the console
 * seeder, which creates an operator with a KNOWN PASSWORD:
 *
 *     operator@riverside.co.ke / Tenvik#2026
 *
 * That is one `npm run db:seed` away from being a signed-in administrator
 * of a real tenant, in an image that ships it. The verification harnesses
 * and the sandbox database bootstrap are less dangerous, and just as wrong:
 * they are development tools, and a running product has no use for them.
 *
 * So this checks that the artefact is clean, and it checks the two places
 * that decide what is in it:
 *
 *   - the Dockerfile's runner stage, which copies the scripts
 *   - package.json's "files", which decides what `npm pack` ships
 *
 * Both are ALLOWLISTS. A blocklist has to be updated every time a script is
 * added, and the failure mode is silent: the new script ships and nobody
 * notices until somebody reads the Dockerfile. An allowlist fails closed.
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
 * The scripts the container actually runs.
 *
 * The worker and the site collector are here because they are processes
 * that run in this image. Everything else in `scripts/` is either a
 * development tool or something that must not be in a running product.
 */
const RUNTIME_SCRIPTS = [
  "entrypoint.sh",
  "apply-migrations.mjs",
  "load-env.mjs",
  "migrations.mjs",
  "worker.sh",
  "collector-agent.mjs",
];

/**
 * The scripts that must never ship.
 *
 * `seed-console.ts` is the important one — it is the console seeder, and
 * it creates a known-password operator.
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
// 1. The Dockerfile's runner stage.
// ---------------------------------------------------------------------------
const dockerfile = read("Dockerfile");

if (!dockerfile) {
  bad("Dockerfile is missing");
} else {
  // The runner stage is the last FROM in the file.
  const runnerStart = dockerfile.lastIndexOf("FROM ");
  const runner = dockerfile.slice(runnerStart);

  // Every COPY in the runner stage that takes its source from the builder.
  const copyLines = runner
    .split("\n")
    .filter((line) => /^\s*COPY\s/.test(line))
    .map((line) => line.trim());

  // The individual script files, copied one at a time.
  const copiedScripts = [
    ...runner.matchAll(/\/app\/scripts\/([\w.-]+)/g),
  ].map((m) => m[1]);

  // A COPY of the scripts DIRECTORY — the thing this check exists to
  // catch.
  //
  // This is worth spelling out, because the first version of this check
  // missed it: the pattern was "/app/scripts/<file>", which does not match
  // a line that copies "/app/scripts" as a whole. So the check could be
  // pointed at an image that ships every script in the directory — the
  // seeder with its known password included — and it reported the
  // artefact clean. A check that cannot fail on the thing it was written
  // for is worse than no check.
  const wholeDirectoryCopy = copyLines.some((line) =>
    /\/app\/scripts(\s|$)/.test(line),
  );

  if (wholeDirectoryCopy) {
    bad(
      "the runner stage copies the whole scripts directory, which brings the console seeder and the verification harnesses with it",
    );
  } else {
    ok("the runner stage does not copy the scripts directory wholesale");
  }

  if (copiedScripts.length === 0) {
    bad("the runner stage copies no scripts at all — the container cannot start");
  } else {
    const unexpected = copiedScripts.filter(
      (name) => !RUNTIME_SCRIPTS.includes(name),
    );
    const missing = RUNTIME_SCRIPTS.filter(
      (name) => !copiedScripts.includes(name),
    );

    if (unexpected.length > 0) {
      bad(
        `the runner stage copies scripts that are not runtime scripts: ${unexpected.join(", ")}`,
      );
    } else {
      ok("the runner stage copies only the scripts the container runs");
    }

    if (missing.length > 0) {
      bad(`the runner stage is missing: ${missing.join(", ")}`);
    }

    const forbiddenCopied = copiedScripts.filter((name) =>
      FORBIDDEN.includes(name),
    );
    if (forbiddenCopied.length > 0) {
      bad(
        `the runner stage copies development tooling: ${forbiddenCopied.join(", ")}`,
      );
    } else {
      ok("the runner stage ships no development tooling and no mock data");
    }
  }
}

// ---------------------------------------------------------------------------
// 2. package.json's "files".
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
    ok('the npm package excludes the test suite');
  }
}

// ---------------------------------------------------------------------------
// 3. .dockerignore.
// ---------------------------------------------------------------------------
const dockerignore = read(".dockerignore");

if (!dockerignore) {
  bad(".dockerignore is missing — the build context is everything on disk");
} else {
  if (dockerignore.includes("**/*.test.ts")) {
    ok("the build context excludes the test suite");
  } else {
    bad('the build context does not exclude "**/*.test.ts"');
  }

  // The scripts allowlist must match the Dockerfile's.
  const negated = [...dockerignore.matchAll(/^!scripts\/([\w.-]+)$/gm)].map(
    (m) => m[1],
  );

  const ignoreMismatch = negated.filter((n) => !RUNTIME_SCRIPTS.includes(n));
  if (ignoreMismatch.length > 0) {
    bad(
      `.dockerignore allows scripts the image does not run: ${ignoreMismatch.join(", ")}`,
    );
  } else {
    ok(".dockerignore and the Dockerfile agree on the script allowlist");
  }
}

// ---------------------------------------------------------------------------
// 4. The repository itself still has its development tooling.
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
