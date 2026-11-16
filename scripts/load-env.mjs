#!/usr/bin/env node
/**
 * Load .env into process.env.
 *
 * WHY THIS EXISTS
 *
 * Next.js loads .env for the application. Plain Node scripts do not. So
 * `node scripts/apply-migrations.mjs` said "DATABASE_URL is not set" on a
 * machine where .env was present and correct — a false failure that reads
 * like a misconfiguration and sends the operator looking in the wrong place.
 *
 * The rules:
 *
 *   * A real environment variable always wins over the file. A deployment
 *     sets DATABASE_URL in the environment; the .env file is a convenience
 *     for development, and it must not override what the host actually
 *     configured.
 *   * The file is optional. A production host may have no .env at all.
 *   * Values are read literally. No interpolation, no expansion: a literal
 *     "$DATABASE_URL" stays that way, because Prisma does not expand it
 *     either, and expanding it here would produce a connection string that
 *     Prisma then misreads.
 *
 * Usage:
 *   import { loadEnv } from "./load-env.mjs";
 *   loadEnv();
 */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

/**
 * Parse a .env file.
 *
 * Deliberately small: KEY=value, optional `export` prefix, `#` comments,
 * optional surrounding quotes. It does not try to be a shell.
 */
function parseEnvFile(contents) {
  const out = {};
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) continue;

    const withoutExport = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eq = withoutExport.indexOf("=");
    if (eq <= 0) continue;

    const key = withoutExport.slice(0, eq).trim();
    let value = withoutExport.slice(eq + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }

    out[key] = value;
  }
  return out;
}

/**
 * Load .env (and .env.local) into process.env.
 *
 * @param {{ root?: string, override?: boolean }} options
 * @returns {string[]} the names of the variables that were loaded
 */
export function loadEnv(options = {}) {
  const base = options.root ?? root;
  const override = options.override ?? false;
  const loaded = [];

  for (const name of [".env.local", ".env"]) {
    let contents;
    try {
      contents = readFileSync(join(base, name), "utf8");
    } catch {
      continue;
    }

    for (const [key, value] of Object.entries(parseEnvFile(contents))) {
      if (!override && process.env[key] !== undefined) continue;
      process.env[key] = value;
      loaded.push(key);
    }
  }

  return loaded;
}

/**
 * The database connection string, under whichever name it was configured.
 *
 * Migration scripts prefer POSTGRES_URL_NON_POOLING. The migration runner
 * keeps a Prisma transaction open while it launches Prisma CLI subprocesses;
 * routing those subprocesses through a small transaction pool can exhaust the
 * pool and leave the production build waiting indefinitely. Other scripts can
 * still fall back to the Prisma pooled URL or DATABASE_URL. The selected URL
 * is exported under both names so child processes use the same connection.
 *
 * Without this, `npm run db:migrate` fails with "Environment variable not
 * found: POSTGRES_PRISMA_URL" on a machine whose .env is perfectly correct,
 * because the script was checking a different name than the schema reads.
 *
 * @returns {string | undefined} the connection string, if there is one
 */
export function databaseUrl() {
  const url =
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.POSTGRES_PRISMA_URL ||
    process.env.DATABASE_URL;
  if (url) {
    process.env.POSTGRES_PRISMA_URL = url;
    process.env.DATABASE_URL = url;
  }
  return url;
}

// Also usable directly: `node scripts/load-env.mjs`
if (import.meta.url === `file://${process.argv[1]}`) {
  // `--shell` prints `export KEY='value'` lines that a bash script can eval.
  // The scripts that need the variables in THEIR OWN shell cannot import
  // this module — a child process's process.env is not the parent's — so
  // this is the only way to hand the values across.
  if (process.argv.includes("--shell")) {
    const loaded = loadEnv();
    for (const key of loaded) {
      const value = process.env[key] ?? "";
      // Single quotes, with embedded single quotes escaped. A value with a
      // newline or a $ in it must survive the shell intact.
      const safe = `'${value.replace(/'/g, `'\\''`)}'`;
      console.log(`export ${key}=${safe}`);
    }
  } else {
    const loaded = loadEnv();
    console.log(
      loaded.length > 0
        ? `Loaded ${loaded.length} variable(s) from .env`
        : "No .env file found; using the environment as-is.",
    );
  }
}
