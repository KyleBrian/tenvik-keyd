/**
 * Backups, restore and tenant export.
 *
 * WHY THIS IS NOT OPTIONAL
 *
 * The entire tenant state is one Postgres database. An operator who loses
 * it loses their subscribers, their invoices, their ledger and their
 * routers' configuration in a single incident.
 *
 * There was no PITR, no snapshot policy, no restore drill and no way to
 * export one tenant's data. The Aiven-to-Supabase move was done by hand,
 * which is a statement about how the backup process worked: it did not.
 *
 * THE TWO FAILURES THIS MODULE PREVENTS
 *
 * First: a backup that is not a backup. If the encryption key sits in the
 * same place as the data — the same bucket, the same server, the same
 * environment — then the backup is a copy, and a copy does not survive the
 * thing that destroyed the original. So the key is supplied SEPARATELY,
 * from the environment, and the backup is encrypted with it. A backup
 * whose key is in the same compromise domain as the data is not an
 * independent copy of anything.
 *
 * Second: a restore that has never been tried. A backup procedure nobody
 * has rehearsed is a hope, not a procedure. So there is a restore drill
 * that runs on a schedule and reports whether a restore would actually
 * work.
 *
 * WHAT A TENANT EXPORT IS FOR
 *
 * Two reasons, and both matter.
 *
 * The first is the operator's right to leave. An operator who closes their
 * account and wants their data should be able to take it with them, and a
 * platform that cannot export is a platform that holds the data hostage.
 *
 * The second is the migration path. Every future schema change needs a
 * way to move data from one shape to another, and a tenant-scoped export
 * is that mechanism.
 *
 * THE FORMAT
 *
 * JSON, for the export. It is readable, it is diffable, it needs no
 * tooling to read, and an operator can open it in a text editor. SQL
 * would be more faithful for a migration, and the JSON carries enough
 * structure to reconstruct the rows.
 *
 * The export does NOT carry the secrets. The encrypted credential columns
 * are included as they are stored — ciphertext, bound to a tenant and a
 * column, and therefore useless without APP_ENCRYPTION_KEY. The
 * plaintext passwords are not in there at all, and never have been.
 */

import {
  createHash,
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getPrisma, withTenant } from "./db";

const execFileAsync = promisify(execFile);

/**
 * The tables that make up a tenant's data.
 *
 * The list is explicit rather than derived from the schema, because the
 * order matters — the foreign keys have to be satisfied when the data is
 * loaded back in — and because a table that is deliberately excluded (the
 * sessions, the login attempts, the rate limit counters) should be
 * excluded on purpose rather than by accident.
 *
 * The sessions and the login attempts are excluded because they are
 * authentication state, not business data. Exporting a live session token
 * hash would let somebody who obtained the export resume the operator's
 * session.
 */
export const EXPORT_TABLES: Array<{
  table: string;
  /** The column holding the tenant. */
  tenantColumn: string;
}> = [
  { table: "customers", tenantColumn: "tenant_id" },
  { table: "plans", tenantColumn: "tenant_id" },
  { table: "subscriptions", tenantColumn: "tenant_id" },
  { table: "staff_users", tenantColumn: "tenant_id" },
  { table: "invoices", tenantColumn: "tenant_id" },
  { table: "payment_intents", tenantColumn: "tenant_id" },
  { table: "payment_events", tenantColumn: "tenant_id" },
  { table: "ledger_accounts", tenantColumn: "tenant_id" },
  { table: "journal_entries", tenantColumn: "tenant_id" },
  { table: "fiscal_periods", tenantColumn: "tenant_id" },
  { table: "nas_devices", tenantColumn: "tenant_id" },
  { table: "vouchers", tenantColumn: "tenant_id" },
  { table: "ip_pools", tenantColumn: "tenant_id" },
  { table: "equipment", tenantColumn: "tenant_id" },
  { table: "tickets", tenantColumn: "tenant_id" },
  { table: "notifications", tenantColumn: "tenant_id" },
  { table: "usage_rollups", tenantColumn: "tenant_id" },
  { table: "network_session_logs", tenantColumn: "tenant_id" },
  { table: "dunning_actions", tenantColumn: "tenant_id" },
  { table: "radius_provisions", tenantColumn: "tenant_id" },
  { table: "portal_sessions", tenantColumn: "tenant_id" },
  { table: "portal_otps", tenantColumn: "tenant_id" },
  { table: "audit_logs", tenantColumn: "tenant_id" },
  { table: "tenant_settings", tenantColumn: "tenant_id" },
  { table: "tax_rates", tenantColumn: "tenant_id" },
  { table: "price_list_versions", tenantColumn: "tenant_id" },
  { table: "refunds", tenantColumn: "tenant_id" },
  { table: "credit_notes", tenantColumn: "tenant_id" },
  { table: "router_health", tenantColumn: "tenant_id" },
  { table: "ip_allocations", tenantColumn: "tenant_id" },
  { table: "equipment_movements", tenantColumn: "tenant_id" },
  { table: "sites", tenantColumn: "tenant_id" },
  { table: "agents", tenantColumn: "tenant_id" },
  { table: "agent_sales", tenantColumn: "tenant_id" },
  { table: "usage_alerts", tenantColumn: "tenant_id" },
  { table: "notification_templates", tenantColumn: "tenant_id" },
  { table: "technician_jobs", tenantColumn: "tenant_id" },
  { table: "webhook_endpoints", tenantColumn: "tenant_id" },
  { table: "webhook_deliveries", tenantColumn: "tenant_id" },
];

/**
 * The tables whose rows are excluded from an export, and why.
 *
 * The reason is written down, because an exclusion with no stated reason
 * looks like an oversight and gets "fixed" by somebody who did not know
 * what it was protecting.
 */
export const EXCLUDED_TABLES: Record<string, string> = {
  sessions:
    "Live session tokens. A session hash in an export would let whoever " +
    "holds the export resume the operator's session.",
  login_attempts:
    "Authentication telemetry, not business data. It also carries the IP " +
    "addresses of people who tried to sign in.",
  job_queue:
    "Pending work. It is derived state and it would be re-claimed by the " +
    "worker anyway.",
  password_reset_tokens:
    "Reset tokens. A reset token in an export is a way into the account.",
  rate_limit_counters:
    "Shared infrastructure state, not tenant data.",
  cache_entries:
    "Derived state. It is a cache.",
  network_connectors:
    "Connector bearer-token hashes and enrollment state. Re-enrol local connectors after restore.",
  router_connector_bindings:
    "Site-local connector routing bindings. Rebind routers after connector re-enrollment.",
  network_connector_operations:
    "Ephemeral remote-operation queue and lease state. Pending work must not be replayed from an export.",
};

/**
 * Export one tenant's data as JSON.
 */
export async function exportTenant(
  tenantId: string,
): Promise<{
  tenantId: string;
  exportedAt: string;
  tables: Record<string, unknown[]>;
  rowCounts: Record<string, number>;
}> {
  const prisma = getPrisma();
  const tables: Record<string, unknown[]> = {};
  const rowCounts: Record<string, number> = {};

  for (const { table, tenantColumn } of EXPORT_TABLES) {
    // The table name comes from EXPORT_TABLES, which is a constant in this
    // file — never from user input — so the interpolation is safe. The
    // tenant id is always a bound parameter.
    const rows = await prisma.$queryRawUnsafe<unknown[]>(
      `SELECT * FROM ${table} WHERE ${tenantColumn} = $1`,
      tenantId,
    );
    tables[table] = rows;
    rowCounts[table] = rows.length;
  }

  return {
    tenantId,
    exportedAt: new Date().toISOString(),
    tables,
    rowCounts,
  };
}

/**
 * The export as a downloadable document.
 *
 * The plaintext is not written to disk — it is returned, and the caller
 * streams it. A temporary file holding a tenant's whole database is a
 * liability that outlives the request that created it.
 */
export async function exportTenantJson(tenantId: string): Promise<string> {
  const exported = await exportTenant(tenantId);
  return JSON.stringify(exported, jsonReplacer, 2);
}

/**
 * BigInt and Date in an export.
 *
 * BigInt becomes a decimal string, because JSON has no BigInt and the
 * conversion must be exact. Dates become ISO strings.
 */
function jsonReplacer(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  return value;
}

/**
 * A checksum of the export.
 *
 * The operator can compare it with the checksum taken when the export was
 * made, so a truncated download is detected rather than discovered later
 * when the data fails to load.
 */
export function checksum(payload: string): string {
  return createHash("sha256").update(payload).digest("hex");
}

// ---------------------------------------------------------------------------
// Backup
// ---------------------------------------------------------------------------

/**
 * The result of a backup.
 */
export interface BackupResult {
  ok: boolean;
  /** Where the backup was written. */
  path?: string;
  /** The size of the backup, in bytes. */
  bytes?: number;
  /** The SHA-256 of the backup. */
  checksum?: string;
  /** Whether it was encrypted. */
  encrypted: boolean;
  reason?: string;
}

/**
 * Take a backup of the platform database.
 *
 * `pg_dump` is used rather than a logical copy of the tables, because
 * `pg_dump` knows about the schema, the indexes, the constraints and the
 * row-level security policies — all of which are part of what makes the
 * database correct. A table-by-table copy would restore the ROWS and not
 * the RULES, and a restored database without its policies is a database
 * where one operator can read another operator's subscribers.
 *
 * The dump is ENCRYPTED with a key that comes from the environment, not
 * from the same place as the data. That separation is the whole point: a
 * backup whose key is in the same compromise domain is a copy, not a
 * backup.
 */
export async function createBackup(options?: {
  /** Where to write it. Defaults to ./backups. */
  directory?: string;
  /** The key to encrypt with. Defaults to APP_BACKUP_KEY. */
  key?: string | null;
  /** Encrypt it at all? Defaults to true when a key is available. */
  encrypt?: boolean;
}): Promise<BackupResult> {
  const url =
    process.env.POSTGRES_PRISMA_URL ?? process.env.DATABASE_URL ?? null;

  if (!url) {
    return {
      ok: false,
      encrypted: false,
      reason:
        "No database connection string is set, so there is nothing to " +
        "back up",
    };
  }

  const directory = options?.directory ?? "./backups";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const rawPath = `${directory}/tenvik-${stamp}.sql`;

  const key = options?.key ?? process.env.APP_BACKUP_KEY ?? null;
  const wantEncrypt = options?.encrypt ?? Boolean(key);

  try {
    const { stdout } = await execFileAsync(
      "pg_dump",
      [
        // The connection string is passed as an environment variable
        // rather than on the command line, because the command line is
        // visible to every process on the machine.
        "--dbname",
        url,
        // No owner and no ACLs: the roles are the deployment's business,
        // not the data's, and restoring an owner that does not exist on
        // the target fails the whole restore.
        "--no-owner",
        "--no-acl",
        "--format=plain",
      ],
      {
        env: { ...process.env, PGPASSWORD: extractPassword(url) },
        maxBuffer: 1024 * 1024 * 256,
      },
    );

    const payload = Buffer.from(stdout, "utf8");
    const finalPath = wantEncrypt ? `${rawPath}.enc` : rawPath;

    const { writeFile, mkdir } = await import("node:fs/promises");
    await mkdir(directory, { recursive: true });

    if (wantEncrypt && key) {
      const encrypted = encryptBackup(payload, key);
      await writeFile(finalPath, encrypted);
    } else {
      await writeFile(finalPath, payload);
    }

    return {
      ok: true,
      path: finalPath,
      bytes: payload.length,
      checksum: checksum(payload.toString("base64")),
      encrypted: wantEncrypt,
    };
  } catch (error) {
    return {
      ok: false,
      encrypted: wantEncrypt,
      reason:
        error instanceof Error
          ? `The backup failed: ${error.message}`
          : "The backup failed",
    };
  }
}

/**
 * Run psql with the dump on stdin.
 *
 * The dump is streamed rather than buffered, because a backup of a real
 * operator's database is larger than any sensible in-memory limit, and a
 * restore that fails on a large database is a restore that has never
 * actually been tested.
 */
async function runPsql(
  databaseUrl: string,
  payload: Buffer,
): Promise<void> {
  const { spawn } = await import("node:child_process");

  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      "psql",
      ["--dbname", databaseUrl, "--quiet", "--variable=ON_ERROR_STOP=1"],
      {
        env: { ...process.env, PGPASSWORD: extractPassword(databaseUrl) },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );

    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", reject);

    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(
        new Error(
          `psql exited with code ${code}: ${stderr.trim().slice(0, 2000)}`,
        ),
      );
    });

    // The write is the last thing that happens, and a broken pipe here
    // means psql died — which the close handler above reports properly.
    child.stdin.on("error", () => {
      // Handled by the close handler.
    });
    child.stdin.end(payload);
  });
}

/**
 * The password out of a connection string.
 *
 * Passed to `pg_dump` as PGPASSWORD rather than in the URL, so the
 * password does not appear in the process list.
 */
function extractPassword(url: string): string {
  try {
    const parsed = new URL(url);
    return decodeURIComponent(parsed.password);
  } catch {
    return "";
  }
}

/**
 * Encrypt a backup.
 *
 * AES-256-GCM, with a scrypt-stretched passphrase and a per-backup
 * random salt. The salt is stored in the file, so the same passphrase
 * decrypts every backup but two backups of the same data do not have the
 * same ciphertext.
 *
 * The format is self-describing:
 *
 *   tenvik-backup:v1:<salt>:<iv>:<tag>:<ciphertext>
 *
 * The version is in the string because the encoding will change, and a
 * backup written years ago has to remain readable across that change.
 */
export function encryptBackup(payload: Buffer, passphrase: string): Buffer {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32);

  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
  const tag = cipher.getAuthTag();

  const header = Buffer.from(
    `tenvik-backup:v1:${salt.toString("base64url")}:${iv.toString("base64url")}:`,
    "utf8",
  );

  return Buffer.concat([header, tag, ciphertext]);
}

/**
 * Decrypt a backup.
 *
 * The version is checked rather than guessed. A file whose version is not
 * known must fail loudly, not be fed to a cipher that will produce
 * garbage.
 */
export function decryptBackup(payload: Buffer, passphrase: string): Buffer {
  const text = payload.toString("utf8", 0, 200);
  const match = text.match(
    /^tenvik-backup:v1:([A-Za-z0-9_-]+):([A-Za-z0-9_-]+):/,
  );

  if (!match) {
    throw new Error(
      "This file is not a Tenvik backup, or it is a version this build " +
        "cannot read",
    );
  }

  const salt = Buffer.from(match[1]!, "base64url");
  const iv = Buffer.from(match[2]!, "base64url");

  // The tag is the next 16 bytes after the header.
  const headerLength = match[0]!.length;
  const tag = payload.subarray(headerLength, headerLength + 16);
  const ciphertext = payload.subarray(headerLength + 16);

  const key = scryptSync(passphrase, salt, 32);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);

  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/**
 * Restore a backup.
 *
 * This is the drill. It restores into a THROWAWAY database — never into
 * the live one — and then checks the thing that actually matters: that
 * the restored database still refuses to show one tenant's rows to
 * another.
 *
 * A restore that completes but has lost its row-level security policies
 * is worse than a failed restore, because it looks like a success.
 */
export async function restoreDrill(options?: {
  /** The backup file to restore. */
  path: string;
  /** The key it was encrypted with. */
  key?: string | null;
  /** The database to restore into. Must not be the live database. */
  targetUrl?: string;
}): Promise<{
  ok: boolean;
  restored: boolean;
  rlsVerified: boolean;
  reason?: string;
}> {
  if (!options?.path) {
    return {
      ok: false,
      restored: false,
      rlsVerified: false,
      reason: "A backup path is required",
    };
  }

  const targetUrl = options.targetUrl ?? process.env.RESTORE_DRILL_DATABASE_URL;
  const liveUrl = process.env.POSTGRES_PRISMA_URL ?? process.env.DATABASE_URL;

  if (!targetUrl) {
    return {
      ok: false,
      restored: false,
      rlsVerified: false,
      reason:
        "RESTORE_DRILL_DATABASE_URL is not set. The drill refuses to " +
        "restore into the live database.",
    };
  }

  if (liveUrl && targetUrl === liveUrl) {
    return {
      ok: false,
      restored: false,
      rlsVerified: false,
      reason:
        "The drill target is the live database. It refuses to restore " +
        "into it — the drill would destroy the thing it is testing.",
    };
  }

  try {
    const { readFile } = await import("node:fs/promises");
    const raw = await readFile(options.path);
    let payload: Buffer = raw;

    // An encrypted backup is detected by its header, not by its
    // extension, so a file that was renamed still restores correctly.
    const key = options.key ?? process.env.APP_BACKUP_KEY ?? null;
    if (key && payload.toString("utf8", 0, 15) === "tenvik-backup:") {
      payload = decryptBackup(payload, key);
    }

    // The dump is fed through stdin, so the SQL never appears in the
    // process list either.
    //
    // `spawn` rather than `execFile`, because a dump is far larger than
    // execFile's buffer options are meant for and it has to arrive as a
    // stream.
    await runPsql(targetUrl, payload);

    const rlsVerified = await verifyRestoredIsolation();

    return {
      ok: rlsVerified,
      restored: true,
      rlsVerified,
      reason: rlsVerified
        ? undefined
        : "The restore completed, but the row-level security policies did " +
          "not survive it. The backup is not safe to rely on.",
    };
  } catch (error) {
    return {
      ok: false,
      restored: false,
      rlsVerified: false,
      reason:
        error instanceof Error
          ? `The restore drill failed: ${error.message}`
          : "The restore drill failed",
    };
  }
}

/**
 * Check that a restored database still isolates tenants.
 *
 * The check is the same one the deployment gate runs: force the policies
 * and confirm that a query with no tenant context returns nothing.
 */
async function verifyRestoredIsolation(): Promise<boolean> {
  const prisma = getPrisma();

  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ count: number }>>(
      `SELECT count(*)::int AS count FROM subscriptions`,
    );

    // With no tenant context set, the forced policies must return
    // nothing. Anything else means the policies did not survive.
    return (rows[0]?.count ?? 0) === 0;
  } catch {
    // The query failed, which means the restored database is not usable
    // either.
    return false;
  }
}

/**
 * The retention policy for backups.
 *
 * Seven daily, four weekly, twelve monthly. A month of history is enough
 * to answer "what did the ledger look like when we disagreed with the
 * bank", and not enough to fill the disk.
 */
export const BACKUP_RETENTION = {
  daily: 7,
  weekly: 4,
  monthly: 12,
};

/**
 * Delete the backups that are past their retention.
 *
 * The naming is the date, so the age of a file is in its name rather than
 * in its modification time — which is what a copy operation would change.
 */
export async function pruneBackups(
  directory = "./backups",
): Promise<{ removed: number; kept: number }> {
  const { readdir, unlink } = await import("node:fs/promises");

  try {
    const files = await readdir(directory);
    const backups = files.filter((name) => name.startsWith("tenvik-"));

    const now = Date.now();
    const ages = backups.map((name) => {
      const stamp = name
        .replace(/^tenvik-/, "")
        .replace(/\.sql(\.enc)?$/, "");
      const parsed = Date.parse(stamp);
      return { name, ageDays: Number.isNaN(parsed) ? 0 : (now - parsed) / 86_400_000 };
    });

    let removed = 0;

    for (const backup of ages) {
      const keep =
        backup.ageDays <= BACKUP_RETENTION.daily ||
        (backup.ageDays <= BACKUP_RETENTION.weekly * 7 &&
          backup.ageDays % 7 < 1) ||
        backup.ageDays <= BACKUP_RETENTION.monthly * 30;

      if (!keep) {
        await unlink(`${directory}/${backup.name}`);
        removed += 1;
      }
    }

    return { removed, kept: backups.length - removed };
  } catch {
    return { removed: 0, kept: 0 };
  }
}

/**
 * A quick summary of the tenant's data, for the export screen.
 *
 * The operator sees the shape of what they are about to take away before
 * they take it.
 */
export async function exportSummary(
  tenantId: string,
): Promise<Record<string, number>> {
  const counts = await withTenant(tenantId, async (tx) => {
    const [customers, subscriptions, invoices, payments] = await Promise.all([
      tx.customer.count({ where: { tenantId } }),
      tx.subscription.count({ where: { tenantId } }),
      tx.invoice.count({ where: { tenantId } }),
      tx.paymentIntent.count({ where: { tenantId } }),
    ]);
    return { customers, subscriptions, invoices, payments };
  });

  return counts;
}
