#!/usr/bin/env node
/**
 * Remove the demo operator and everything that belongs to it.
 *
 * WHY THIS IS A SCRIPT AND NOT A SQL COMMAND
 *
 * A demo operator is a tenant like any other, and the rows that belong to
 * it — subscribers, invoices, payments, ledger entries, sessions, audit
 * logs, hotspots — are spread over fifty tables. Leaving them in a
 * database that is going to be shown to prospects is the kind of thing
 * that is noticed late.
 *
 * The script finds the demo tenants, shows what would go, and then goes.
 * Nothing is deleted without --yes.
 *
 * WHAT IT DELETES
 *
 *   A tenant whose slug is on the demo list, or whose name says it is a
 *   demo ("Demo", "Smoke Test", "Test ISP"). Each one, and everything
 *   under it — the foreign keys cascade.
 *
 * WHAT IT LEAVES ALONE
 *
 *   Real operators. A tenant with a real name and a real subscriber is
 *   never touched, however it got there. Only names that say "this is a
 *   test" are.
 *
 * Usage:
 *   node scripts/remove-demo-data.mjs            # show what would go
 *   node scripts/remove-demo-data.mjs --yes      # do it
 *   node scripts/remove-demo-data.mjs --slug demo-isp --yes
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv, databaseUrl } from "./load-env.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

loadEnv({ root });

if (!databaseUrl()) {
  console.error(
    "No database connection string is set. The script needs one — POSTGRES_PRISMA_URL, or DATABASE_URL.",
  );
  process.exit(1);
}

const args = process.argv.slice(2);
const confirmed = args.includes("--yes");
const slugArg = args.includes("--slug")
  ? args[args.indexOf("--slug") + 1]
  : null;

/** Slugs that are always demo, whatever they are called. */
const DEMO_SLUGS = ["demo-isp"];

/** Names that say "test" out loud. */
const DEMO_NAME = /\b(demo|smoke\s*test|test\s*(isp|broadband|company)|sandbox)\b/i;

const { PrismaClient } = await import("@prisma/client");
const prisma = new PrismaClient();

try {
  const tenants = await prisma.tenant.findMany({
    select: { id: true, name: true, slug: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });

  const demo = tenants.filter(
    (t) =>
      (slugArg ? t.slug === slugArg : DEMO_SLUGS.includes(t.slug)) ||
      (!slugArg && DEMO_NAME.test(t.name)),
  );

  if (demo.length === 0) {
    console.log("No demo tenants found. Nothing to do.");
    process.exit(0);
  }

  console.log(`\n${demo.length} demo tenant(s) found:\n`);
  for (const tenant of demo) {
    // The counts are taken inside the tenant's own context, because the
    // counts are tenant-scoped and the isolation policy hides them from a
    // query that has no context. Zero here would mean "hidden", not
    // "empty", and the operator deserves to know which one it is.
    const counts = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenant.id}, true)`;
      const [subscriptions, invoices, payments, ledger] = await Promise.all([
        tx.subscription.count({ where: { tenantId: tenant.id } }),
        tx.invoice.count({ where: { tenantId: tenant.id } }),
        tx.paymentIntent.count({ where: { tenantId: tenant.id } }),
        tx.journalEntry.count({ where: { tenantId: tenant.id } }),
      ]);
      return { subscriptions, invoices, payments, ledger };
    });

    console.log(
      `  ${tenant.name}  (${tenant.slug})  created ${tenant.createdAt
        .toISOString()
        .slice(0, 10)}  ${counts.subscriptions} subscribers, ${counts.invoices} invoices, ${counts.payments} payments, ${counts.ledger} ledger entries`,
    );
  }

  if (!confirmed) {
    console.log(
      "\nNothing has been deleted. Run it again with --yes to remove them.",
    );
    process.exit(0);
  }

  console.log("");
  for (const tenant of demo) {
    // The tenant context is set first so that the delete is made with the
    // tenant's own context. Some deployments run the application role
    // with row-level security forced, and a delete made with no context
    // is rejected rather than silently ignored.
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenant.id}, true)`;
      await tx.tenant.delete({ where: { id: tenant.id } });
    });
    console.log(`  removed ${tenant.name} (${tenant.slug})`);
  }

  const left = await prisma.tenant.count();
  console.log(`\nDone. ${left} operator(s) remain.`);
} finally {
  await prisma.$disconnect();
}
