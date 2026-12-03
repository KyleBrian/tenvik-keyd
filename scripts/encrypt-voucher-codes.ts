/**
 * Backfill legacy plaintext voucher codes into the protected representation.
 * Dry run: pnpm db:encrypt-vouchers
 * Apply:    pnpm db:encrypt-vouchers -- --apply
 * Uses the application encryption key; never put keys in SQL migrations.
 */
import { PrismaClient } from "@prisma/client";
import { decryptSecret, encryptSecret, secretContext } from "../lib/crypto";
import { hashVoucherCode } from "../lib/billing/vouchers";
import { loadEnv } from "./load-env.mjs";

loadEnv({ root: process.cwd() });

// This is a one-time data migration, not an application request. Require a
// direct PostgreSQL connection so row locks and tenant transactions are not
// routed through a transaction pooler. Never print the URL.
const directDatabaseUrl =
  process.env.POSTGRES_URL_NON_POOLING ?? process.env.DIRECT_URL;
if (!directDatabaseUrl) {
  throw new Error(
    "Set POSTGRES_URL_NON_POOLING (or DIRECT_URL) to the direct database connection before running the voucher backfill.",
  );
}
if (!process.env.APP_ENCRYPTION_KEY?.trim()) {
  throw new Error(
    "APP_ENCRYPTION_KEY is required and must remain unchanged after this backfill.",
  );
}
const databaseHost = new URL(directDatabaseUrl).hostname;
if (databaseHost.endsWith(".pooler.supabase.com")) {
  throw new Error(
    "The voucher backfill requires the direct Supabase database host, not a pooler endpoint.",
  );
}
const prisma = new PrismaClient({
  datasources: { db: { url: directDatabaseUrl } },
});
const apply = process.argv.includes("--apply");

interface TenantRow { id: string }
interface VoucherRow {
  id: string;
  tenant_id: string;
  code: string;
  code_encrypted: string | null;
}

async function main(): Promise<void> {
  let migrated = 0;
  let failed = 0;
  const tenants = await prisma.$queryRawUnsafe<TenantRow[]>(
    "SELECT id FROM tenants ORDER BY id",
  );

  for (const tenant of tenants) {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(
        "SELECT set_config('app.tenant_id', $1, true)",
        tenant.id,
      );
      const rows = await tx.$queryRawUnsafe<VoucherRow[]>(
        "SELECT id, tenant_id, code, code_encrypted FROM vouchers WHERE tenant_id = $1::uuid ORDER BY id FOR UPDATE",
        tenant.id,
      );

      const seenCodes = new Set<string>();
      for (const row of rows) {
        const lookupHash = row.code_encrypted
          ? row.code
          : hashVoucherCode(row.tenant_id, row.code);
        if (seenCodes.has(lookupHash)) {
          throw new Error(
            "Duplicate voucher codes exist in tenant " +
              tenant.id +
              "; resolve duplicates before encryption",
          );
        }
        seenCodes.add(lookupHash);
      }

      for (const row of rows) {
        if (row.code_encrypted !== null) continue;
        try {
          const context = secretContext(
            row.tenant_id + ":" + row.id,
            "voucher_code",
          );
          const encrypted = encryptSecret(row.code, { context });
          if (decryptSecret(encrypted, { context }) !== row.code) {
            throw new Error("encrypted voucher did not round-trip");
          }
          const lookupHash = hashVoucherCode(row.tenant_id, row.code);
          if (apply) {
            const updated = await tx.$executeRawUnsafe(
              "UPDATE vouchers SET code = $1, code_encrypted = $2 WHERE id = $3::uuid AND tenant_id = $4::uuid AND code_encrypted IS NULL",
              lookupHash,
              encrypted,
              row.id,
              row.tenant_id,
            );
            if (updated !== 1) {
              throw new Error("voucher row changed before its protected code was saved");
            }
          }
          migrated += 1;
        } catch (error) {
          failed += 1;
          const message = error instanceof Error ? error.message : String(error);
          console.error("Voucher " + row.id + " was not migrated: " + message);
        }
      }
    });
  }

  console.log("Mode: " + (apply ? "APPLY" : "DRY RUN"));
  console.log(
    (apply ? "Voucher codes encrypted: " : "Voucher codes ready to encrypt: ") +
      migrated,
  );
  console.log("Voucher codes left for investigation: " + failed);
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error("Voucher code encryption failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
