/**
 * Prove that one operator cannot see another's data.
 *
 * WHY THIS IS A SCRIPT AND NOT A TEST
 *
 * The RLS policies were enabled on every table, and the gate reported the
 * tenant isolation as complete — and it was not. PostgreSQL does not apply
 * a table's policies to the role that OWNS the table, and the application
 * role owns every table, so every policy was skipped for the only role
 * that ever connected.
 *
 * A check that asks "is RLS enabled? is there a policy?" cannot see that.
 * The only way to know the isolation is real is to try to cross it.
 *
 * So this script tries to cross it, four ways:
 *
 *   1. A query with NO tenant context at all. It must see nothing.
 *   2. A query inside tenant A's context, with no tenant filter. It must
 *      see only A's rows. This is the shape the dashboard uses, and it is
 *      the one that leaked: a brand-new operator was shown the demo
 *      operator's subscribers and MRR.
 *   3. A query inside tenant A's context asking for tenant B's row by id.
 *      It must see nothing.
 *   4. A write into tenant A's context for a row belonging to tenant B.
 *      It must be refused.
 *
 * Run it with:
 *   pnpm exec tsx scripts/e2e-isolation.ts
 */
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { withIdentity, withLoginAttemptRetention, withPlatformAdmin, withTenant, withToken } from "../lib/db";
import { loadEnv } from "./load-env.mjs";

loadEnv({ root: process.cwd() });

const prisma = new PrismaClient();

const TENANT_A = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const TENANT_B = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb";

async function main() {
  const problems: string[] = [];

  // Two operators, each with one subscriber.
  for (const [id, name, account] of [
    [TENANT_A, "Isolation A ISP", "ACC-AAA"],
    [TENANT_B, "Isolation B ISP", "ACC-BBB"],
  ] as const) {
    await prisma.tenant.upsert({
      where: { id },
      update: {},
      create: { id, name, slug: `isolation-${account.toLowerCase()}` },
    });
  }

  /**
   * Find or create one customer for a tenant.
   *
   * The lookup has to run inside the tenant's context, because the
   * customers table is RLS-forced — a query with no tenant context sees
   * nothing, which is the entire point.
   */
  async function customerFor(tenantId: string, accountNumber: string, name: string) {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE app_user`;
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;

      const found = await tx.customer.findFirst({
        where: { tenantId },
        select: { id: true },
      });
      if (found) return found.id;

      const created = await tx.customer.create({
        data: {
          tenantId,
          accountNumber,
          fullName: name,
          phone: accountNumber === "ACC-AAA" ? "254700000001" : "254700000002",
          status: "active",
        },
        select: { id: true },
      });
      return created.id;
    });
  }

  // Both tenants need a customer. The check below asserts that tenant A
  // sees EXACTLY ONE row — its own — and a tenant with no rows of its own
  // would see zero, which is indistinguishable from the isolation
  // failing.
  const customerA = await customerFor(TENANT_A, "ACC-AAA", "Isolation Test A");
  const customerB = await customerFor(TENANT_B, "ACC-BBB", "Isolation Test B");
  void customerA;

  // 1. No tenant context at all.
  const noContext = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE app_user`;
    return tx.$queryRawUnsafe<{ count: bigint }[]>("SELECT count(*) AS count FROM customers");
  });
  const noContextCount = Number(noContext[0]?.count ?? 0n);
  console.log(`1. no tenant context -> ${noContextCount} customer row(s) visible`);
  if (noContextCount !== 0) {
    problems.push(
      `a query with no tenant context saw ${noContextCount} customer row(s) — the isolation is not in force`,
    );
  }

  // 2. Inside tenant A, with no tenant filter. This is the dashboard's
  //    shape, and the one that leaked.
  const asA = await withTenant(TENANT_A, async (tx) => {
    const rows = await tx.customer.findMany();
    return rows;
  });
  console.log(`2. tenant A, no filter -> ${asA.length} customer row(s)`);
  if (asA.length !== 1 || asA[0]?.tenantId !== TENANT_A) {
    problems.push(
      `tenant A saw ${asA.length} customer row(s) with no filter; it must see exactly its own`,
    );
  }

  // 3. Inside tenant A, asking for tenant B's row by id.
  const crossRead = await withTenant(TENANT_A, async (tx) => {
    const rows = await tx.customer.findMany({ where: { id: customerB } });
    return rows;
  });
  console.log(`3. tenant A asking for tenant B's row -> ${crossRead.length} row(s)`);
  if (crossRead.length !== 0) {
    problems.push("tenant A read tenant B's customer row");
  }

  // 4. A write into tenant A's context for a row belonging to tenant B.
  // A raw statement rather than the client, so the refusal does not print
  // a scary Prisma error to the console.
  //
  // The check is on the number of rows AFFECTED, not on whether the
  // statement threw. With row-level security, an UPDATE that matches a row
  // the caller cannot see affects zero rows and raises nothing — the write
  // is silently refused, which is the correct and the quieter behaviour.
  let affected = -1;
  try {
    affected = await withTenant(TENANT_A, async (tx) =>
      tx.$executeRawUnsafe(
        `UPDATE customers SET full_name = 'HACKED' WHERE id = $1::uuid`,
        customerB,
      ),
    );
  } catch {
    affected = 0;
  }
  const writeRefused = affected === 0;
  console.log(
    `4. tenant A writing to tenant B's row -> ${writeRefused ? "refused (0 rows affected)" : `ALLOWED (${affected} rows affected)`}`,
  );
  if (!writeRefused) {
    problems.push(
      `tenant A was allowed to write to tenant B's customer row (${affected} rows affected)`,
    );
  }

  // 6. Null-tenant platform audit events are not visible to tenant sessions.
  // Provision a disposable allow-listed identity to verify the positive path.
  const PLATFORM_ADMIN = "cccccccc-3333-4333-8333-cccccccccccc";
  const platformIdentity = await prisma.identity.upsert({
    where: { id: PLATFORM_ADMIN },
    update: { email: "isolation-platform-admin@invalid.test" },
    create: { id: PLATFORM_ADMIN, email: "isolation-platform-admin@invalid.test", fullName: "Isolation Platform Admin" },
    select: { id: true },
  });
  // A tenant-less native handoff must still be able to create a session,
  // while an ordinary tenant context must not see that session.
  const handoffTokenHash = `native-handoff-${randomUUID()}`;
  await withIdentity(PLATFORM_ADMIN, (tx) =>
    tx.identityToken.create({
      data: {
        identityId: PLATFORM_ADMIN,
        purpose: "native_handoff",
        tokenHash: handoffTokenHash,
        expiresAt: new Date(Date.now() + 2 * 60 * 1000),
      },
    }),
  );
  const nativeSession = await withToken(handoffTokenHash, async (tx) => {
    const handoff = await tx.identityToken.findUnique({
      where: { tokenHash: handoffTokenHash },
      select: { identityId: true },
    });
    if (!handoff) throw new Error("native handoff fixture could not be read");
    await tx.identityToken.update({
      where: { tokenHash: handoffTokenHash },
      data: { usedAt: new Date() },
    });
    await tx.$queryRaw`SELECT set_config('app.identity_id', ${handoff.identityId}, true)`;
    return tx.session.create({
      data: {
        tokenHash: `native-session-${randomUUID()}`,
        identityId: handoff.identityId,
        tenantId: null,
        staffUserId: null,
        expiresAt: new Date(Date.now() + 14 * 86400000),
      },
      select: { id: true, identityId: true, tenantId: true },
    });
  });
  if (nativeSession.identityId !== PLATFORM_ADMIN || nativeSession.tenantId !== null) {
    problems.push("tenant-less native handoff did not create an identity-scoped session");
  }
  const tenantCannotReadNativeSession = await withTenant(TENANT_A, (tx) =>
    tx.session.findMany({ where: { id: nativeSession.id } }),
  );
  if (tenantCannotReadNativeSession.length !== 0) {
    problems.push("ordinary tenant session could read a tenant-less native session");
  }

  await withTenant(TENANT_A, (tx) => tx.staffUser.create({
    data: {
      tenantId: TENANT_A,
      identityId: PLATFORM_ADMIN,
      email: "isolation-platform-admin@invalid.test",
      fullName: "Isolation Platform Admin",
      role: "viewer",
      status: "active",
    },
  }));

  await withTenant(TENANT_B, (tx) => tx.staffUser.create({
    data: {
      tenantId: TENANT_B,
      identityId: null,
      email: "isolation-platform-admin@invalid.test",
      fullName: "Legacy orphan staff row",
      role: "viewer",
      status: "disabled",
    },
  }));
  const removedLegacyStaff = await withIdentity(PLATFORM_ADMIN, (tx) =>
    tx.staffUser.deleteMany({
      where: { identityId: null, email: "isolation-platform-admin@invalid.test" },
    }),
  );
  const remainingLegacyStaff = await withTenant(TENANT_B, (tx) =>
    tx.staffUser.findMany({ where: { email: "isolation-platform-admin@invalid.test" } }),
  );
  if (removedLegacyStaff.count < 1 || remainingLegacyStaff.length !== 0) {
    problems.push("identity-scoped deletion did not remove its legacy orphan staff row");
  }


  // A legacy staff actor can have no actor_identity_id on its audit event.
  // Account deletion must clear the staff FK and request metadata before the
  // staff row is deleted, while leaving the audit evidence itself intact.
  const legacyAuditStaff = await withTenant(TENANT_B, (tx) =>
    tx.staffUser.create({
      data: {
        tenantId: TENANT_B,
        identityId: null,
        email: "isolation-platform-admin@invalid.test",
        fullName: "Legacy audit actor",
        role: "viewer",
        status: "disabled",
      },
      select: { id: true },
    }),
  );
  const legacyAuditAction = "e2e.isolation.legacy_staff_audit";
  await withTenant(TENANT_B, (tx) =>
    tx.auditLog.create({
      data: {
        tenantId: TENANT_B,
        actorStaffId: legacyAuditStaff.id,
        actorRole: "viewer",
        action: legacyAuditAction,
        entity: "test",
        entityId: "legacy-staff",
        ip: "192.0.2.44",
        userAgent: "legacy staff test",
        requestId: "legacy-staff-audit-cleanup",
      },
    }),
  );
  await withTenant(TENANT_B, async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.identity_id', ${PLATFORM_ADMIN}, true)`;
    await tx.$executeRaw`
      UPDATE audit_logs
         SET actor_staff_id = NULL, ip = NULL, user_agent = NULL, request_id = NULL
       WHERE tenant_id = ${TENANT_B}::uuid
         AND actor_identity_id IS NULL
         AND actor_staff_id IN (
           SELECT s.id FROM staff_users s
            WHERE s.tenant_id = ${TENANT_B}::uuid
              AND s.identity_id IS NULL
              AND lower(s.email) = lower('isolation-platform-admin@invalid.test')
         )
    `;
    await tx.staffUser.delete({ where: { id: legacyAuditStaff.id } });
  });
  const legacyAuditAfterCleanup = await withTenant(TENANT_B, (tx) =>
    tx.auditLog.findFirst({ where: { action: legacyAuditAction } }),
  );
  if (
    !legacyAuditAfterCleanup ||
    legacyAuditAfterCleanup.actorStaffId !== null ||
    legacyAuditAfterCleanup.ip !== null ||
    legacyAuditAfterCleanup.userAgent !== null ||
    legacyAuditAfterCleanup.requestId !== null
  ) {
    problems.push("legacy staff audit metadata was not anonymised before staff deletion");
  }

  const tenantAuditAction = "e2e.isolation.tenant_audit";
  const tenantBAuditAction = "e2e.isolation.tenant_b_audit";
  const platformAuditAction = "account.deleted";
  await withTenant(TENANT_A, (tx) => tx.auditLog.create({
    data: {
      tenantId: TENANT_A,
      actorIdentityId: PLATFORM_ADMIN,
      actorStaffId: "dddddddd-4444-4444-8444-dddddddddddd",
      actorRole: "admin",
      action: tenantAuditAction,
      entity: "test",
      entityId: "tenant-a",
      ip: "192.0.2.20",
      userAgent: "Tenvik isolation test",
      requestId: "audit-anonymisation-test",
    },
  }));
  await withTenant(TENANT_B, (tx) => tx.auditLog.create({
    data: {
      tenantId: TENANT_B,
      actorIdentityId: PLATFORM_ADMIN,
      actorRole: "admin",
      action: tenantBAuditAction,
      entity: "test",
      entityId: "tenant-b",
    },
  }));
  const anonymisedActor = await withIdentity(PLATFORM_ADMIN, (tx) =>
    tx.$executeRaw`
      UPDATE audit_logs
         SET actor_identity_id = NULL, actor_staff_id = NULL,
             ip = NULL, user_agent = NULL, request_id = NULL
       WHERE tenant_id = ${TENANT_A}::uuid
         AND actor_identity_id = ${PLATFORM_ADMIN}::uuid
    `,
  );
  const anonymisedRows = await withTenant(TENANT_A, (tx) =>
    tx.auditLog.findMany({ where: { action: tenantAuditAction } }),
  );
  if (
    anonymisedActor < 1 ||
    anonymisedRows.some((row) => row.actorIdentityId !== null || row.actorStaffId !== null || row.ip !== null || row.userAgent !== null || row.requestId !== null)
  ) {
    problems.push("an identity could not safely anonymise its own audit actor metadata");
  }
  const anonymisedDeletionEvent = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE app_user`;
    await tx.$executeRaw`SELECT set_config('app.identity_id', ${PLATFORM_ADMIN}, true)`;
    return tx.$executeRaw`
      INSERT INTO audit_logs
        (tenant_id, actor_identity_id, actor_role, action, entity, entity_id, ip, user_agent, request_id, after)
      VALUES
        (NULL, ${PLATFORM_ADMIN}::uuid, 'identity_owner', ${platformAuditAction}, 'identity', NULL,
         '192.0.2.31', 'isolation test', 'platform-audit-cleanup', '{"organisations":1}'::jsonb)
    `;
  });
  const anonymisedPlatformActor = await withIdentity(PLATFORM_ADMIN, (tx) =>
    tx.$executeRaw`
      UPDATE audit_logs
         SET actor_identity_id = NULL, actor_staff_id = NULL,
             ip = NULL, user_agent = NULL, request_id = NULL
       WHERE tenant_id IS NULL
         AND actor_identity_id = ${PLATFORM_ADMIN}::uuid
         AND action = ${platformAuditAction}
    `,
  );
  const tenantAuditRows = await withTenant(TENANT_A, (tx) =>
    tx.auditLog.findMany({ where: { action: { in: [tenantAuditAction, tenantBAuditAction, platformAuditAction] } } }),
  );
  const tenantBAuditRows = await withTenant(TENANT_B, (tx) =>
    tx.auditLog.findMany({ where: { action: { in: [tenantAuditAction, tenantBAuditAction, platformAuditAction] } } }),
  );
  if (
    tenantAuditRows.length !== 1 ||
    tenantAuditRows.some((row) => row.tenantId !== TENANT_A || row.action !== tenantAuditAction) ||
    tenantBAuditRows.length !== 1 ||
    tenantBAuditRows.some((row) => row.tenantId !== TENANT_B || row.action !== tenantBAuditAction)
  ) {
    problems.push("tenant audit reads crossed tenant boundaries or exposed a platform account-deletion event");
  }
  console.log("6. audit isolation -> A sees own event; B sees own event; neither sees account.deleted");

  // Provision the allow-list entry as the trusted database owner.
  await prisma.platformAdmin.upsert({
    where: { identityId: PLATFORM_ADMIN },
    update: {},
    create: { identityId: PLATFORM_ADMIN },
  });
  let appUserCannotReadAllowlist = false;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE app_user`;
      await tx.platformAdmin.findUnique({ where: { identityId: PLATFORM_ADMIN } });
    });
  } catch {
    appUserCannotReadAllowlist = true;
  }
  if (!appUserCannotReadAllowlist) {
    problems.push("app_user can read the platform administrator allow-list");
  }
  // SET ROLE from a privileged migration/runtime connection is not a valid
  // test of what app_user itself can assume: PostgreSQL evaluates membership
  // against the original session principal. Inspect app_user's actual role
  // memberships directly instead.
  const appRoleMemberships = await prisma.$queryRaw<Array<{
    canReadPlatformAudit: boolean;
    canRunRetention: boolean;
  }>>`
    SELECT
      pg_has_role('app_user', 'platform_audit_reader', 'MEMBER') AS "canReadPlatformAudit",
      pg_has_role('app_user', 'login_attempt_retention', 'MEMBER') AS "canRunRetention"
  `;
  if (appRoleMemberships[0]?.canReadPlatformAudit) {
    problems.push("app_user can assume the platform audit reader role");
  }
  if (appRoleMemberships[0]?.canRunRetention) {
    problems.push("app_user can assume the login-attempt retention role");
  }

  const platformAdminEvents = await withPlatformAdmin(PLATFORM_ADMIN, (tx) =>
    tx.auditLog.findMany({
      where: { tenantId: null, action: platformAuditAction },
      select: { id: true, tenantId: true, action: true, actorRole: true, createdAt: true },
    }),
  );
  if (
    platformAdminEvents.length !== 1 ||
    platformAdminEvents[0]?.tenantId !== null ||
    anonymisedDeletionEvent !== 1 || anonymisedPlatformActor !== 1
  ) {
    problems.push("platform admin could not read the anonymised account-deletion event");
  }
  console.log("7. allow-listed platform admin -> anonymised account.deleted event visible");

  // A tenant cannot enter the restricted database role through forged GUCs,
  // even when it guesses the real allow-listed administrator's UUID.
  const deniedPlatformContext = await withPlatformAdmin(TENANT_A, async () => true).then(
    () => false,
    () => true,
  );
  if (!deniedPlatformContext) problems.push("a non-allow-listed identity entered platform-admin context");
  const forgedPlatformContext = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE app_user`;
    await tx.$executeRaw`SELECT set_config('app.identity_id', ${PLATFORM_ADMIN}, true)`;
    await tx.$executeRaw`SELECT set_config('app.platform_admin_id', ${PLATFORM_ADMIN}, true)`;
    return tx.auditLog.findMany({ where: { tenantId: null, action: platformAuditAction } });
  });
  if (forgedPlatformContext.length !== 0) {
    problems.push("forged platform-admin GUCs exposed null-tenant audit events");
  }
  console.log("8. forged admin GUCs under app_user -> denied, including real admin UUID");

  // 8. Null-tenant login attempts are hidden from tenant sessions too.
  const tenantAttemptEmail = "isolation-a@invalid.test";
  const tenantBAttemptEmail = "isolation-b@invalid.test";
  // Match the disposable platform identity so a forged app.identity_id
  // would expose this row if an identity-GUC self-read policy were present.
  const globalAttemptEmail = "isolation-platform-admin@invalid.test";
  const freshGlobalAttemptEmail = `isolation-global-fresh-${Date.now()}@invalid.test`;
  const expiredGlobalAttemptId = randomUUID();
  const freshGlobalAttemptId = randomUUID();
  const oldAttemptAt = new Date(Date.now() - 91 * 86400000);
  await withTenant(TENANT_A, (tx) => tx.loginAttempt.create({
    data: { tenantId: TENANT_A, email: tenantAttemptEmail, ip: "192.0.2.10", ok: false, createdAt: oldAttemptAt },
  }));
  await withTenant(TENANT_B, (tx) => tx.loginAttempt.create({
    data: { tenantId: TENANT_B, email: tenantBAttemptEmail, ip: "192.0.2.12", ok: false, createdAt: oldAttemptAt },
  }));
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE app_user`;
    await tx.$executeRaw`INSERT INTO login_attempts (id, tenant_id, email, ip, ok, created_at) VALUES (${expiredGlobalAttemptId}::uuid, NULL, ${globalAttemptEmail}, '192.0.2.11', false, ${oldAttemptAt}), (${freshGlobalAttemptId}::uuid, NULL, ${freshGlobalAttemptEmail}, '192.0.2.13', true, NOW())`;
  });
  const tenantAttempts = await withTenant(TENANT_A, (tx) => tx.loginAttempt.findMany({
    where: { email: { in: [tenantAttemptEmail, tenantBAttemptEmail, globalAttemptEmail] } },
  }));
  const tenantBAttempts = await withTenant(TENANT_B, (tx) => tx.loginAttempt.findMany({
    where: { email: { in: [tenantAttemptEmail, tenantBAttemptEmail, globalAttemptEmail] } },
  }));
  if (
    tenantAttempts.length !== 1 ||
    tenantAttempts.some((attempt) => attempt.tenantId !== TENANT_A || attempt.email !== tenantAttemptEmail) ||
    tenantBAttempts.length !== 1 ||
    tenantBAttempts.some((attempt) => attempt.tenantId !== TENANT_B || attempt.email !== tenantBAttemptEmail)
  ) {
    problems.push("login-attempt reads crossed tenant boundaries or exposed null-tenant records");
  }
  console.log("10. login-attempt isolation -> A sees own row; B sees own row; neither sees global row");
  const globalAttemptsForAdmin = await withPlatformAdmin(PLATFORM_ADMIN, (tx) =>
    tx.loginAttempt.findMany({
      where: { tenantId: null },
      select: { id: true, tenantId: true, createdAt: true },
    }),
  );
  if (globalAttemptsForAdmin.length < 1) {
    problems.push("an allow-listed platform admin could not read null-tenant login telemetry");
  }
  console.log("11. allow-listed platform admin login telemetry -> " + globalAttemptsForAdmin.length + " global row(s)");

  const forgedLoginContext = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE app_user`;
    await tx.$executeRaw`SELECT set_config('app.identity_id', ${PLATFORM_ADMIN}, true)`;
    await tx.$executeRaw`SELECT set_config('app.platform_admin_id', ${PLATFORM_ADMIN}, true)`;
    return tx.loginAttempt.findMany({ where: { tenantId: null } });
  });
  if (forgedLoginContext.length !== 0) {
    problems.push("forged platform-admin GUCs exposed null-tenant login attempts");
  }
  console.log("11b. forged admin GUCs under app_user -> no global login attempts");
  await withLoginAttemptRetention((tx) =>
    tx.loginAttempt.deleteMany({
      where: { createdAt: { lt: new Date(Date.now() - 90 * 86400000) } },
    }),
  );
  const [expiredGlobalAttempt, preservedFreshAttempt] = await Promise.all([
    withPlatformAdmin(PLATFORM_ADMIN, (tx) =>
      tx.loginAttempt.findMany({
        where: { id: expiredGlobalAttemptId },
        select: { id: true, tenantId: true, createdAt: true },
      }),
    ),
    withPlatformAdmin(PLATFORM_ADMIN, (tx) =>
      tx.loginAttempt.findMany({
        where: { id: freshGlobalAttemptId },
        select: { id: true, tenantId: true, createdAt: true },
      }),
    ),
  ]);
  if (
    expiredGlobalAttempt.length !== 0 ||
    preservedFreshAttempt.length !== 1 ||
    preservedFreshAttempt[0]?.createdAt.getTime() < Date.now() - 90 * 86400000
  ) {
    problems.push("the retention role did not remove expired global attempts while preserving recent telemetry");
  }

  await prisma.platformAdmin.deleteMany({ where: { identityId: PLATFORM_ADMIN } });
  // The audit actor FK is ON DELETE SET NULL. Deleting the identity after
  // metadata cleanup must therefore succeed without rewriting the evidence.
  await prisma.identity.delete({ where: { id: platformIdentity.id } });
  const retainedDeletionEvents = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE platform_audit_reader`;
    return tx.auditLog.findMany({
      where: { tenantId: null, action: platformAuditAction },
      select: { id: true, tenantId: true, action: true, actorRole: true },
    });
  });
  if (retainedDeletionEvents.length !== 1 || retainedDeletionEvents[0]?.tenantId !== null) {
    problems.push("identity deletion removed the platform audit event instead of retaining the anonymised evidence");
  }
  const orphanedStaffRows = await withTenant(TENANT_A, (tx) =>
    tx.staffUser.findMany({ where: { identityId: PLATFORM_ADMIN } }),
  );
  if (orphanedStaffRows.length !== 0) {
    problems.push("identity deletion left staff authorisation records behind");
  }

  // And the ledger, which is the most sensitive table there is.
  const ledgerNoContext = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE app_user`;
    return tx.$queryRawUnsafe<{ count: bigint }[]>("SELECT count(*) AS count FROM journal_lines");
  });
  const ledgerCount = Number(ledgerNoContext[0]?.count ?? 0n);
  console.log(`12. no tenant context -> ${ledgerCount} ledger line(s) visible`);
  if (ledgerCount !== 0) {
    problems.push(`the ledger showed ${ledgerCount} line(s) with no tenant context`);
  }

  console.log("");
  if (problems.length > 0) {
    console.log("PROBLEMS:");
    for (const p of problems) console.log(`  - ${p}`);
    process.exitCode = 1;
    return;
  }

  console.log("PASS — the isolation is real. One operator cannot read or write");
  console.log("another operator's data, and a query with no tenant context sees");
  console.log("nothing at all.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
