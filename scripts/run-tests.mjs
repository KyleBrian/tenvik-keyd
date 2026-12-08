import { existsSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

function collectTests(directory, pattern, found = []) {
  if (!existsSync(directory)) return found;

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      collectTests(path, pattern, found);
    } else if (entry.isFile() && pattern.test(entry.name)) {
      found.push(path);
    }
  }

  return found;
}

function run(command, args, label) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error) {
    console.error(`Unable to start ${label}:`, result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const typeScriptTests = collectTests("lib", /\.test\.ts$/).sort();
const desktopTests = collectTests("desktop", /\.test\.cjs$/).sort();
const scriptTests = collectTests("scripts", /\.test\.mjs$/).sort();

if (typeScriptTests.length === 0 && desktopTests.length === 0 && scriptTests.length === 0) {
  console.error("No test files were discovered.");
  process.exit(1);
}

if (typeScriptTests.length > 0) {
  const tsxCli = resolve("node_modules", "tsx", "dist", "cli.mjs");
  if (!existsSync(tsxCli)) {
    console.error("tsx is not installed. Run pnpm install before testing.");
    process.exit(1);
  }
  run(process.execPath, [tsxCli, "--test", ...typeScriptTests], "TypeScript tests");
}

if (desktopTests.length > 0) {
  run(process.execPath, ["--test", ...desktopTests], "desktop tests");
}

if (scriptTests.length > 0) {
  run(process.execPath, ["--test", ...scriptTests], "script tests");
}

// The release metadata gates. CI runs these as separate steps on the release
// branches, and running them here too means a local `pnpm test` before cutting
// a desktop or Android build catches a version mismatch, a stale icon, or a
// missing updater feed assertion — rather than the release job doing it.
run(process.execPath, ["scripts/verify-desktop-client.mjs"], "desktop release verification");
run(process.execPath, ["scripts/verify-mobile-assets.mjs"], "mobile release verification");

// Every registry entry, dashboard link and API call must resolve to a real
// file. This is the check that would have caught a page passing props a
// merged component no longer took.
run(process.execPath, ["scripts/route-check.mjs"], "route and link check");

if (process.env.GITHUB_HEAD_REF?.startsWith("release/")) {
  run(
    process.execPath,
    ["scripts/smoke-test-production.mjs"],
    "read-only production smoke tests",
  );
}
