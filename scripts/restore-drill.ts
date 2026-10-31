#!/usr/bin/env node
/**
 * The restore drill.
 *
 * A backup procedure nobody has rehearsed is a hope, not a procedure.
 * So the drill runs on a schedule: it takes the most recent backup,
 * restores it into a THROWAWAY database, and checks the thing that
 * actually matters — that the restored database still refuses to show
 * one tenant's rows to another.
 *
 * WHY IT NEVER RESTORES INTO THE LIVE DATABASE
 *
 * Because the drill would destroy the thing it is testing. It refuses
 * outright if the target and the live database are the same URL, rather
 * than trusting the operator to have set the variable correctly.
 *
 * WHY THE RLS CHECK IS THE POINT
 *
 * A restore that completes but has lost its row-level security policies
 * is worse than a failed restore, because it looks like a success.
 *
 * The restored database would have every subscriber's details, every
 * operator's credentials and every invoice — and no policy stopping one
 * operator's query from returning another operator's rows. So the drill
 * checks the policies after the restore, and reports the drill as FAILED
 * if they did not survive.
 *
 * Usage:
 *   RESTORE_DRILL_DATABASE_URL=postgresql://... node scripts/restore-drill.ts
 *   node scripts/restore-drill.ts --file /var/backups/tenvik/tenvik-....sql.enc
 */

import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { restoreDrill } from "../lib/backups";

/**
 * The backup to drill.
 *
 * From the command line, or from LATEST_BACKUP_PATH, or the newest file
 * in the backup directory.
 */
async function pickBackup(): Promise<string | null> {
  const index = process.argv.indexOf("--file");
  if (index !== -1 && process.argv[index + 1]) {
    return process.argv[index + 1]!;
  }

  if (process.env.LATEST_BACKUP_PATH) {
    return process.env.LATEST_BACKUP_PATH;
  }

  const directory = process.env.BACKUP_DIRECTORY ?? "./backups";

  try {
    const files = await readdir(directory);
    const backups = files.filter((name) => name.startsWith("tenvik-"));

    if (backups.length === 0) return null;

    const dated = await Promise.all(
      backups.map(async (name) => {
        const info = await stat(join(directory, name));
        return { name, modified: info.mtimeMs };
      }),
    );

    dated.sort((a, b) => b.modified - a.modified);
    return join(directory, dated[0]!.name);
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const target = process.env.RESTORE_DRILL_DATABASE_URL;

  if (!target) {
    console.error(
      "RESTORE_DRILL_DATABASE_URL is not set. The drill refuses to " +
        "restore into the live database, so it needs a throwaway target.",
    );
    process.exit(1);
  }

  const path = await pickBackup();

  if (!path) {
    console.error("No backup was found to drill.");
    process.exit(1);
  }

  console.log(`Restoring ${path} into the drill database...`);

  const result = await restoreDrill({ path });

  if (!result.ok) {
    console.error(
      `The drill FAILED: ${result.reason ?? "the restore did not verify"}`,
    );
    console.error(
      "\nA failed drill means the backup is not safe to rely on. Do not " +
        "delete the older backups until this passes.\n",
    );
    process.exit(1);
  }

  console.log("The drill passed.");
  console.log("  The backup restored cleanly.");
  console.log("  The row-level security policies survived it.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
