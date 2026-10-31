/**
 * Backup and export.
 *
 * The operator-facing half of lib/backups.ts.
 *
 * WHAT IS EXPOSED, AND WHY
 *
 * A tenant export is the operator's own data. It is available to an
 * administrator, it is audited, and it never contains a plaintext
 * credential.
 *
 * A backup is the platform's own business, not one operator's. So the
 * backup routes are administrator-only, they report the state of the
 * backup process rather than the contents of a backup, and they never
 * return a backup's bytes to the browser — a backup is the whole
 * database, and serving it over HTTP would put every operator's data in
 * one downloadable file.
 *
 * The restore drill writes to a THROWAWAY database and reports whether it
 * worked. It refuses to restore into the live database, and it verifies
 * that the row-level security policies survived — a restore that
 * completed without its policies is a database where one operator can
 * read another operator's subscribers, and that is worse than a failed
 * restore because it looks like a success.
 */

import { json } from "@/lib/http";
import { apiPermission, apiStaff } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  checksum,
  createBackup,
  exportSummary,
  exportTenantJson,
  pruneBackups,
  restoreDrill,
} from "@/lib/backups";
import { audit, auditContext } from "@/lib/audit";

export const dynamic = "force-dynamic";

/**
 * The state of the backup process.
 *
 * What the operator needs to know: is there a backup, how old is it, and
 * did the last restore drill work. Not what is in it.
 */
export async function GET(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const permitted = await apiPermission("manageSettings");
  if (!permitted.ok) {
    return json({ error: permitted.error }, { status: permitted.status });
  }

  // The list of backup files on disk, with their ages.
  const { readdir, stat } = await import("node:fs/promises");
  const directory = process.env.BACKUP_DIRECTORY ?? "./backups";

  let backups: Array<{
    name: string;
    bytes: number;
    ageHours: number;
  }> = [];

  try {
    const files = await readdir(directory);
    for (const name of files) {
      if (!name.startsWith("tenvik-")) continue;
      const info = await stat(`${directory}/${name}`);
      backups.push({
        name,
        bytes: info.size,
        ageHours: Math.round((Date.now() - info.mtimeMs) / 3_600_000),
      });
    }
    backups.sort((a, b) => a.ageHours - b.ageHours);
  } catch {
    // No backup directory yet. That is a state the operator should be
    // told about, not an error to hide.
    backups = [];
  }

  const newest = backups[0] ?? null;

  return json({
    directory,
    backups,
    newest,
    // A backup older than a day is a problem worth naming. The platform
    // loses up to a day of billing activity without one.
    stale: newest !== null && newest.ageHours > 24,
    encrypted: Boolean(process.env.APP_BACKUP_KEY),
    // The key is set or it is not. Its VALUE is never returned.
    keyConfigured: Boolean(process.env.APP_BACKUP_KEY),
    drillConfigured: Boolean(process.env.RESTORE_DRILL_DATABASE_URL),
    exportSummary: await exportSummary(session.tenantId),
  });
}

/**
 * Take a backup, export the tenant's data, or run the restore drill.
 */
export async function POST(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const permitted = await apiPermission("manageSettings");
  if (!permitted.ok) {
    return json({ error: permitted.error }, { status: permitted.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  let body: {
    action?: "backup" | "export" | "drill" | "prune";
    path?: string;
  };
  try {
    body = await request.json();
  } catch {
    return json(
      { error: "invalid_body", message: "The body must be JSON" },
      { status: 400 },
    );
  }

  const action = body.action ?? "export";

  if (action === "export") {
    const payload = await exportTenantJson(session.tenantId);

    await audit(
      auditContext(session, request),
      "tenant.exported",
      "tenant",
      session.tenantId,
      { after: { bytes: payload.length } },
    );

    // The export is returned as a download, with the checksum in a header
    // so the operator can verify that what they received is what was
    // produced.
    return new Response(payload, {
      status: 200,
      headers: {
        "content-type": "application/json",
        "content-disposition": `attachment; filename="tenvik-export-${session.tenantId}.json"`,
        "x-content-checksum": checksum(payload),
        "cache-control": "no-store",
      },
    });
  }

  if (action === "backup") {
    const result = await createBackup();
    return json(result, { status: result.ok ? 200 : 500 });
  }

  if (action === "drill") {
    // The drill needs a backup to drill. Without one the answer is a
    // clear "there is nothing to restore", not a failure the operator has
    // to interpret.
    const path = body.path ?? process.env.LATEST_BACKUP_PATH;
    if (!path) {
      return json(
        {
          ok: false,
          restored: false,
          rlsVerified: false,
          reason:
            "No backup was named, and LATEST_BACKUP_PATH is not set. Take " +
            "a backup first.",
        },
        { status: 400 },
      );
    }

    const result = await restoreDrill({ path });
    return json(result, { status: result.ok ? 200 : 500 });
  }

  if (action === "prune") {
    const result = await pruneBackups();
    return json(result);
  }

  return json(
    {
      error: "unknown_action",
      message: `"${action}" is not something this endpoint can do`,
      actions: ["backup", "export", "drill", "prune"],
    },
    { status: 400 },
  );
}
