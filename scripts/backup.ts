#!/usr/bin/env node
/**
 * Take a backup of the platform database.
 *
 * This is the script the scheduler runs. It is a thin wrapper around
 * lib/backups.ts, and it exists as a script because the scheduler wants
 * a command, not a function.
 *
 * WHAT IT DOES
 *
 *   1. Writes a `pg_dump` of the platform database.
 *   2. Encrypts it with APP_BACKUP_KEY, if one is set.
 *   3. Removes the backups that are past their retention.
 *
 * THE KEY IS SEPARATE ON PURPOSE
 *
 * APP_BACKUP_KEY is not APP_ENCRYPTION_KEY and it is not in the same
 * place as the data. A backup encrypted with a key that sits beside it
 * is a copy, and a copy does not survive the thing that destroyed the
 * original.
 *
 * Usage:
 *   APP_BACKUP_KEY=... node scripts/backup.ts
 *   node scripts/backup.ts --dir /var/backups/tenvik
 */

import { createBackup, pruneBackups } from "../lib/backups";

/**
 * The directory the backups are written to.
 *
 * From the command line, or from BACKUP_DIRECTORY, or the default.
 */
function directory(): string {
  const index = process.argv.indexOf("--dir");
  if (index !== -1 && process.argv[index + 1]) {
    return process.argv[index + 1]!;
  }
  return process.env.BACKUP_DIRECTORY ?? "./backups";
}

async function main(): Promise<void> {
  const target = directory();

  console.log(`Taking a backup into ${target}...`);

  const result = await createBackup({ directory: target });

  if (!result.ok) {
    console.error(`The backup failed: ${result.reason}`);
    process.exit(1);
  }

  console.log(
    `Wrote ${result.path} (${Math.round((result.bytes ?? 0) / 1024)} KB)` +
      `${result.encrypted ? ", encrypted" : ", NOT ENCRYPTED"}`,
  );

  if (!result.encrypted) {
    // A loud warning rather than a silent success. An unencrypted backup
    // of a database full of personal data on a disk nobody is thinking
    // about is a real risk, and it should be noticed on the day it
    // happens rather than discovered later.
    console.warn(
      "\nWARNING: this backup is not encrypted. Set APP_BACKUP_KEY to a " +
        "key stored separately from the database.\n",
    );
  }

  const pruned = await pruneBackups(target);
  console.log(`Pruned ${pruned.removed} old backup(s); ${pruned.kept} kept.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
