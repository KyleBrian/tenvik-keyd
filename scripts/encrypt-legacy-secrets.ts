/**
 * Move credentials that are stored in the clear into the encrypted form.
 *
 * WHY THIS IS A SCRIPT AND NOT A MIGRATION
 *
 * Encrypting a value needs the key. A key does not belong in a SQL
 * migration file — it would end up in version control, in a build
 * artefact, and in every dump of the migration directory. So the move
 * happens here, using the same crypto helper the application itself uses.
 *
 * There are two kinds of credential to move:
 *
 *   1. The RADIUS shared secret. The old `nas_devices.secret` column held
 *      it in the clear and the new `nas_devices.radius_secret` column holds
 *      it encrypted. Migration 0008 drops the old column, so the value has
 *      to be moved first or it is simply gone.
 *
 *   2. The M-Pesa and Airtel tenant credentials. Legacy plaintext values
 *      in the consumer secret, passkey, client secret and callback secret
 *      columns are encrypted in place with tenant/field-bound contexts.
 *   3. The M-Pesa initiator password in the tenant_settings JSON document.
 *      It is migrated under the tenant's RLS context.
 *
 * THE ORDER MATTERS FOR THE FIRST ONE
 *
 *     npm run db:encrypt-secrets     # this script — move the values
 *     npm run db:migrate             # applies 0007, then 0008 (drops the column)
 *
 * If 0008 runs first, the plaintext is gone and the value cannot be
 * recovered. Every router on that deployment stops authenticating its
 * subscribers, and nothing in the platform says why.
 *
 * Running this twice is harmless. Values that are already encrypted are
 * left alone.
 */

import { PrismaClient } from "@prisma/client";
import { encryptSecret, decryptSecret, secretContext } from "../lib/crypto";
import { loadEnv } from "./load-env.mjs";

loadEnv({ root: process.cwd() });

const prisma = new PrismaClient();

/** Collected failures, reported at the end. */
const failures: string[] = [];

/** Does this table exist? */
async function tableExists(table: string): Promise<boolean> {
  const rows = await prisma.$queryRawUnsafe<{ exists: boolean }[]>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = $1
     ) AS exists`,
    table,
  );
  return rows[0]?.exists === true;
}

/** Does this column exist on this table? */
async function columnExists(table: string, column: string): Promise<boolean> {
  const rows = await prisma.$queryRawUnsafe<{ exists: boolean }[]>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2
     ) AS exists`,
    table,
    column,
  );
  return rows[0]?.exists === true;
}

interface LegacyRow {
  id: string;
  tenant_id: string;
  name: string;
  secret: string;
}

interface TenantRow {
  id: string;
  slug: string;
  name: string;
}

/**
 * Encrypt a value and write it back to the same column.
 *
 * The value is read back before it is trusted. A value that was written
 * but cannot be decrypted is worse than no value at all, because it looks
 * migrated.
 */
async function encryptInPlace(
  table: string,
  column: string,
  tenantId: string,
  plaintext: string,
): Promise<void> {
  const encrypted = encryptSecret(plaintext, {
    context: secretContext(tenantId, column),
  });

  const roundTripped = decryptSecret(encrypted, {
    context: secretContext(tenantId, column),
  });
  if (roundTripped !== plaintext) {
    throw new Error("the encrypted value did not read back correctly");
  }

  const updated = await prisma.$executeRawUnsafe(
    `UPDATE ${table} SET ${column} = $1, updated_at = NOW() WHERE id = $2::uuid AND ${column} = $3`,
    encrypted,
    tenantId,
    plaintext,
  );
  if (updated !== 1) {
    throw new Error("the credential row changed during the backfill");
  }

  const stored = await prisma.$queryRawUnsafe<{ value: string }[]>(
    `SELECT ${column} AS value FROM ${table} WHERE id = $1::uuid`,
    tenantId,
  );
  if (!stored[0]) throw new Error("the encrypted value could not be read back");
  const decrypted = decryptSecret(stored[0].value, {
    context: secretContext(tenantId, column),
  });
  if (decrypted !== plaintext) {
    throw new Error("the stored ciphertext did not decrypt to the original value");
  }
}

/**
 * The M-Pesa credentials, on the tenant row.
 *
 * These are per tenant, so the tenant is the row that owns the value and
 * the tenant is also what the ciphertext is bound to.
 */
async function encryptTenantPaymentCredentials(): Promise<{ moved: number; left: number }> {
  if (!(await tableExists("tenants"))) {
    console.log("No tenants table. Nothing to move.");
    return { moved: 0, left: 0 };
  }

  const targets = [
    { column: "mpesa_consumer_secret", label: "M-Pesa consumer secret" },
    { column: "mpesa_passkey", label: "M-Pesa passkey" },
    { column: "airtel_client_secret", label: "Airtel client secret" },
    { column: "airtel_callback_secret", label: "Airtel callback secret" },
  ];

  let moved = 0;
  let left = 0;

  for (const target of targets) {
    if (!(await columnExists("tenants", target.column))) continue;

    // Fetch each credential with its own tenant id. Never nest a global
    // credential query inside a tenant loop: ciphertext is bound to the
    // row's tenant, not to whichever tenant happens to be in the loop.
    const rows = await prisma.$queryRawUnsafe<
      { id: string; slug: string; value: string }[]
    >(
      `SELECT id, slug, ${target.column} AS value FROM tenants
       WHERE ${target.column} IS NOT NULL AND ${target.column} <> ''
       ORDER BY slug`,
    );

    for (const row of rows) {
      const context = secretContext(row.id, target.column);
      if (row.value.startsWith("enc:v1:")) {
        try {
          decryptSecret(row.value, { context });
        } catch {
          failures.push(
            `${row.slug} / ${target.label}: ciphertext is not bound to this tenant and field; restore/re-enter the credential`,
          );
          left++;
        }
        continue;
      }

      try {
        await encryptInPlace("tenants", target.column, row.id, row.value);
        moved++;
        console.log(`  moved  ${row.slug} / ${target.label}`);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        failures.push(`${row.slug} / ${target.label}: ${reason}`);
        console.error(`  FAILED ${row.slug} / ${target.label} — ${reason}`);
        left++;
      }
    }
  }

  return { moved, left };
}

/**
 * Migrate the initiator password stored inside each tenant's M-Pesa settings
 * JSON document. This field uses the same tenant/field-bound credential
 * format as the tenant columns, but it must be updated through tenant RLS.
 */
async function encryptMpesaInitiatorPasswords(): Promise<{ moved: number; left: number }> {
  if (!(await tableExists("tenant_settings")) || !(await columnExists("tenant_settings", "data"))) {
    console.log("No tenant_settings.data table. No initiator passwords to move.");
    return { moved: 0, left: 0 };
  }

  const tenants = await prisma.$queryRawUnsafe<TenantRow[]>(
    `SELECT id, slug, name FROM tenants ORDER BY slug`,
  );
  let moved = 0;
  let left = 0;

  for (const tenant of tenants) {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenant.id}, true)`;

      const rows = await tx.$queryRaw<{ data: unknown }[]>`
        SELECT data
        FROM tenant_settings
        WHERE tenant_id = ${tenant.id}::uuid
          AND section = 'mpesa'
      `;

      for (const row of rows) {
        const doc =
          typeof row.data === "object" && row.data !== null
            ? (row.data as Record<string, unknown>)
            : {};
        const stored = doc.initiatorPassword;
        if (typeof stored !== "string" || stored.trim().length === 0) continue;

        const context = secretContext(tenant.id, "mpesa_initiator_password");
        if (stored.startsWith("enc:v1:")) {
          try {
            decryptSecret(stored, { context });
          } catch {
            failures.push(
              `${tenant.slug} / M-Pesa initiator password: ciphertext is not bound to this tenant and field; re-enter the credential`,
            );
            left++;
          }
          continue;
        }

        try {
          const encrypted = encryptSecret(stored, { context });
          if (decryptSecret(encrypted, { context }) !== stored) {
            throw new Error("the encrypted value did not read back correctly");
          }

          const updated = await tx.$executeRaw`
            UPDATE tenant_settings
            SET data = jsonb_set(data, '{initiatorPassword}', to_jsonb(${encrypted}::text), true),
                updated_at = NOW()
            WHERE tenant_id = ${tenant.id}::uuid
              AND section = 'mpesa'
              AND data->>'initiatorPassword' = ${stored}
          `;
          if (updated !== 1) {
            throw new Error("the settings row changed during the backfill");
          }

          const verify = await tx.$queryRaw<{ value: string }[]>`
            SELECT data->>'initiatorPassword' AS value
            FROM tenant_settings
            WHERE tenant_id = ${tenant.id}::uuid
              AND section = 'mpesa'
          `;
          if (
            !verify[0]?.value ||
            decryptSecret(verify[0].value, { context }) !== stored
          ) {
            throw new Error("the stored initiator password did not decrypt correctly");
          }

          moved++;
          console.log(`  moved  ${tenant.slug} / M-Pesa initiator password`);
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          failures.push(`${tenant.slug} / M-Pesa initiator password: ${reason}`);
          console.error(`  FAILED ${tenant.slug} / M-Pesa initiator password — ${reason}`);
          left++;
        }
      }
    });
  }

  return { moved, left };
}

/**
 * The RADIUS shared secret, from the legacy column into the new one.
 */
async function encryptRadiusSecrets(): Promise<{ moved: number; left: number }> {
  if (!(await tableExists("nas_devices"))) {
    console.log("No nas_devices table. Nothing to move.");
    return { moved: 0, left: 0 };
  }

  if (!(await columnExists("nas_devices", "secret"))) {
    console.log(
      "No legacy `secret` column on nas_devices. Nothing to move — this " +
        "database has already been migrated.",
    );
    return { moved: 0, left: 0 };
  }

  // The target column has to exist before anything can be written to it.
  // On a fresh database this is the first time it is created, because the
  // backfill runs before the migrations.
  if (!(await columnExists("nas_devices", "radius_secret"))) {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE nas_devices ADD COLUMN IF NOT EXISTS radius_secret text`,
    );
    console.log("Created nas_devices.radius_secret.");
  }

  const tenants = await prisma.$queryRawUnsafe<TenantRow[]>(
    `SELECT id, slug, name FROM tenants ORDER BY slug`,
  );

  let moved = 0;
  let left = 0;

  for (const tenant of tenants) {
    // The row-level security policy on nas_devices is bound to
    // app.tenant_id. Setting it transaction-locally means this script reads
    // exactly the rows that tenant owns, whether or not the connecting role
    // happens to own the table. A migration tool that quietly reads another
    // operator's routers is not a tool anybody should trust.
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenant.id}, true)`;

      const rows = await tx.$queryRaw<LegacyRow[]>`
        SELECT id, tenant_id, name, secret
        FROM nas_devices
        WHERE secret IS NOT NULL
          AND secret <> ''
          AND (radius_secret IS NULL OR radius_secret = '')
      `;

      for (const row of rows) {
        try {
          const encrypted = encryptSecret(row.secret, {
            context: secretContext(row.tenant_id, "radius_secret"),
          });

          const roundTripped = decryptSecret(encrypted, {
            context: secretContext(row.tenant_id, "radius_secret"),
          });
          if (roundTripped !== row.secret) {
            throw new Error("the encrypted value did not read back correctly");
          }

          await tx.$executeRaw`
            UPDATE nas_devices
            SET radius_secret = ${encrypted}
            WHERE id = ${row.id}::uuid
              AND tenant_id = ${row.tenant_id}::uuid
          `;
          moved += 1;
          console.log(`  moved  ${tenant.slug} / ${row.name} (${row.id})`);
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          failures.push(`${tenant.slug} / ${row.name}: ${reason}`);
          console.error(`  FAILED ${tenant.slug} / ${row.name} — ${reason}`);
          left += 1;
        }
      }
    });
  }

  // Anything still holding a plaintext secret after this run.
  const remaining = await prisma.$queryRawUnsafe<{ count: bigint }[]>(
    `SELECT count(*) AS count FROM nas_devices
     WHERE secret IS NOT NULL AND secret <> ''
       AND (radius_secret IS NULL OR radius_secret = '')`,
  );
  const stillPlain = Number(remaining[0]?.count ?? 0n);
  left = Math.max(left, stillPlain);

  return { moved, left };
}

async function main() {
  if (!process.env.APP_ENCRYPTION_KEY) {
    console.error(
      "APP_ENCRYPTION_KEY is not set, so the secret cannot be encrypted.\n" +
        'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
    );
    process.exit(1);
  }

  console.log("M-Pesa and Airtel tenant credentials:");
  const payments = await encryptTenantPaymentCredentials();
  console.log("");
  console.log("M-Pesa initiator passwords:");
  const initiators = await encryptMpesaInitiatorPasswords();
  console.log("");
  console.log("RADIUS shared secrets:");
  const radius = await encryptRadiusSecrets();

  const moved = payments.moved + initiators.moved + radius.moved;
  const left = payments.left + initiators.left + radius.left;

  console.log("");
  console.log(`Moved ${moved} credential(s) into the encrypted form.`);

  if (left > 0) {
    console.log("");
    console.log(
      `${left} credential(s) were left unmigrated or could not be verified. ` +
        "Fix the failures below and run this again. Do not apply the legacy " +
        "RADIUS-column removal until every remaining router secret has been moved.",
    );
    if (failures.length > 0) {
      console.error("");
      console.error("Some credentials could not be moved:");
      for (const f of failures) console.error(`  - ${f}`);
    }
    process.exit(1);
  }

  console.log("Nothing was left behind. It is safe to run the migrations now.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
