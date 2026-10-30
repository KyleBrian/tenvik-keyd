/**
 * Load .env before the test suite runs.
 *
 * WHY THIS EXISTS
 *
 * Vitest does not put the values from .env into process.env. A test that
 * touches the database therefore failed with "Environment variable not
 * found", on a machine whose .env was present and perfectly correct — and
 * it failed the same way whether or not a database was actually running.
 * The only way to get past it was to export the variable by hand, which
 * means `npm test` did not test what the application does.
 *
 * The same rules as the application apply, and they come from the same
 * helper:
 *
 *   * A real environment variable always wins over the file. A deployment
 *     host configures the environment; the file is a convenience.
 *   * The file is optional. A machine with no .env and no database fails
 *     on the connection, which is the honest failure.
 *   * Values are read literally. A literal "$POSTGRES_PRISMA_URL" stays
 *     that way, because Prisma does not expand it either.
 */

import { loadEnv, databaseUrl } from "./scripts/load-env.mjs";

loadEnv();

// The schema reads POSTGRES_PRISMA_URL and the scripts speak about
// DATABASE_URL. Exporting both, pointing at the same string, means neither
// the application nor a test has to care which one is configured.
databaseUrl();
