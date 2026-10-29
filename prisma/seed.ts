/**
 * Seed data.
 *
 * Populates a demo operator so every screen renders with realistic content
 * rather than empty tables. Safe to run repeatedly — it clears the tenant's
 * demo data first.
 *
 *   npx prisma db seed
 */

import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../lib/auth";
import { advancePeriod } from "../lib/billing/proration";
import { encryptSecret, secretContext } from "../lib/crypto";

const prisma = new PrismaClient();

const TENANT_SLUG = "demo-isp";
const TRIAL_DAYS = 14;

async function main() {
  console.log("Seeding demo operator...");

  const passwordHash = await hashPassword("demo1234");

  const tenant = await prisma.tenant.upsert({
    where: { slug: TENANT_SLUG },
    update: {},
    create: {
      name: "Demo Broadband Ltd",
      slug: TENANT_SLUG,
      mpesaEnvironment: "sandbox",
      mpesaShortCode: "600000",
    },
  });

  // Everything below is tenant-scoped, so it runs inside one transaction
  // that carries the tenant context.
  //
  // Migration 0010 turns on FORCE ROW LEVEL SECURITY, which means the
  // policies apply to the role that OWNS these tables — which is the role
  // the seed runs as. A write without app.tenant_id set is rejected by the
  // policy, which is the correct behaviour and is exactly what stopped a
  // brand-new operator from being shown another operator's subscribers.
  //
  // So the seed sets the context, exactly as every other write path in the
  // platform does.
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenant.id}, true)`;

    // --- Staff -------------------------------------------------------------
    const staff = await Promise.all(
      [
        ["admin@demo.co.ke", "Alice Admin", "admin"],
        ["tech@demo.co.ke", "Ted Technician", "technician"],
        ["accounts@demo.co.ke", "Achi Accountant", "accountant"],
      ].map(([email, fullName, role]) =>
        tx.staffUser.upsert({
          where: { tenantId_email: { tenantId: tenant.id, email: email! } },
          update: {},
          create: {
            tenantId: tenant.id,
            email: email!,
            fullName: fullName!,
            role: role!,
            passwordHash,
          },
        }),
      ),
    );
    console.log(`  staff: ${staff.length}`);

    // --- Ledger accounts ---------------------------------------------------
    const accounts = [
      ["1000", "Cash on Hand", "asset"],
      ["1100", "M-Pesa Float", "asset"],
      ["1200", "Accounts Receivable", "asset"],
      ["2000", "Deferred Revenue", "liability"],
      ["2100", "VAT Output", "liability"],
      ["4000", "Subscription Revenue", "revenue"],
      ["5000", "Bandwidth Cost", "expense"],
    ] as const;

    for (const [code, name, type] of accounts) {
      await tx.ledgerAccount.upsert({
        where: { tenantId_code: { tenantId: tenant.id, code } },
        update: {},
        create: { tenantId: tenant.id, code, name, type },
      });
    }
    console.log(`  ledger accounts: ${accounts.length}`);

    // --- Plans --------------------------------------------------------------
    const planDefs = [
      {
        name: "Home 5 Mbps",
        slug: "home-5mbps",
        priceMinor: 150000n,
        downloadKbps: 5000,
        uploadKbps: 1000,
        dataCapBytes: 100n * 1024n * 1024n * 1024n,
        radiusGroup: "plan-5m",
      },
      {
        name: "Home 10 Mbps",
        slug: "home-10mbps",
        priceMinor: 250000n,
        downloadKbps: 10000,
        uploadKbps: 2000,
        dataCapBytes: 200n * 1024n * 1024n * 1024n,
        radiusGroup: "plan-10m",
      },
      {
        name: "Business 20 Mbps",
        slug: "business-20mbps",
        priceMinor: 500000n,
        downloadKbps: 20000,
        uploadKbps: 5000,
        dataCapBytes: 500n * 1024n * 1024n * 1024n,
        radiusGroup: "plan-20m",
      },
      {
        name: "Hotspot Daily",
        slug: "hotspot-daily",
        priceMinor: 5000n,
        downloadKbps: 2000,
        uploadKbps: 1000,
        dataCapBytes: 2n * 1024n * 1024n * 1024n,
        radiusGroup: "plan-hotspot",
      },
      {
        name: "Free Trial 14 Days",
        slug: "free-trial",
        priceMinor: 0n,
        downloadKbps: 2000,
        uploadKbps: 1000,
        dataCapBytes: 10n * 1024n * 1024n * 1024n,
        radiusGroup: "trial",
      },
    ];

    const plans = [];
    for (const p of planDefs) {
      plans.push(
        await tx.plan.upsert({
          where: { tenantId_slug: { tenantId: tenant.id, slug: p.slug } },
          update: {},
          create: {
            tenantId: tenant.id,
            name: p.name,
            slug: p.slug,
            description: p.name,
            priceMinor: p.priceMinor,
            downloadKbps: p.downloadKbps,
            uploadKbps: p.uploadKbps,
            dataCapBytes: p.dataCapBytes,
            radiusGroup: p.radiusGroup,
          },
        }),
      );
    }
    console.log(`  plans: ${plans.length}`);

    // --- Customers and subscriptions ---------------------------------------
    const now = new Date();
    const customerDefs = [
      ["ACC-0001", "Grace Wanjiru", "254712345001", 0, 60],
      ["ACC-0002", "Peter Mwangi", "254712345002", 1, 20],
      ["ACC-0003", "Sarah Njeri", "254712345003", 1, 5],
      ["ACC-0004", "Kevin Otieno", "254712345004", 1, -3],
      ["ACC-0005", "Mercy Achieng", "254712345005", 2, 90],
      ["ACC-0006", "Daniel Kimani", "254712345006", 2, 45],
      ["ACC-0007", "Lydia Chebet", "254712345007", 3, 15],
      ["ACC-0008", "Joseph Mutua", "254712345008", 4, 2],
    ] as const;

    let created = 0;
    for (const [accountNumber, fullName, phone, planIdx, daysAgo] of customerDefs) {
      const existing = await tx.customer.findFirst({
        where: { tenantId: tenant.id, accountNumber },
      });
      if (existing) continue;

      const plan = plans[planIdx]!;
      const isTrial = plan.priceMinor === 0n;
      const startedAt = new Date(now.getTime() - daysAgo * 86400000);
      const { start, end } = advancePeriod(startedAt, "month");

      const customer = await tx.customer.create({
        data: {
          tenantId: tenant.id,
          accountNumber,
          fullName,
          phone,
          email: `${accountNumber.toLowerCase()}@example.co.ke`,
          status: "active",
        },
      });

      await tx.subscription.create({
        data: {
          tenantId: tenant.id,
          customerId: customer.id,
          planId: plan.id,
          status: daysAgo < 0 ? "suspended" : "active",
          cycleAnchor: startedAt,
          currentPeriodStart: start,
          currentPeriodEnd: end,
          radiusUsername: accountNumber.toLowerCase().replace(/[^a-z0-9]/g, ""),
          isTrial,
          trialEndsAt: isTrial
            ? new Date(startedAt.getTime() + TRIAL_DAYS * 86400000)
            : null,
          trialAutoConvert: isTrial,
          autoRenew: true,
        },
      });
      created++;
    }
    console.log(`  customers+subscriptions: ${created}`);

    // --- RADIUS clients ----------------------------------------------------
    //
    // The shared secret is stored encrypted. If APP_ENCRYPTION_KEY is not set,
    // the demo router is seeded without one and the operator sets it from the
    // network page — a demo secret in the clear is worse than no demo secret.
    const demoSecret = (() => {
      try {
        return encryptSecret("demo-shared-secret-change-me", {
          context: secretContext(tenant.id, "radius_secret"),
        });
      } catch {
        console.log(
          "  nas_devices: APP_ENCRYPTION_KEY is not set, so the demo router has no shared secret",
        );
        return null;
      }
    })();

    await tx.nasDevice.upsert({
      where: { tenantId_nasName: { tenantId: tenant.id, nasName: "10.44.0.2" } },
      update: {},
      create: {
        tenantId: tenant.id,
        name: "Edge PPPoE 01",
        nasName: "10.44.0.2",
        shortName: "edge-pppoe-01",
        vendor: "mikrotik",
        radiusSecret: demoSecret,
        coaPort: 3799,
      },
    });

    await tx.equipment.upsert({
      where: { tenantId_name: { tenantId: tenant.id, name: "CPE-0001" } },
      update: {},
      create: {
        tenantId: tenant.id,
        name: "CPE-0001",
        category: "cpe",
        vendor: "Ubiquiti",
        model: "U6-Lite",
        serialNumber: "U6L-00123",
        status: "in_service",
        location: "Kilimani",
      },
    });

    await tx.ipPool.upsert({
      where: { tenantId_name: { tenantId: tenant.id, name: "PPPoE Pool" } },
      update: {},
      create: {
        tenantId: tenant.id,
        name: "PPPoE Pool",
        cidr: "10.10.10.0/24",
        gateway: "10.10.10.1",
        dns: "1.1.1.1,8.8.8.8",
        purpose: "pppoe",
      },
    });

    // The ticket is keyed by (tenant_id, reference), so it is an upsert like
    // everything else here. A bare create() would make the seed fail on the
    // second run with a unique-constraint error, and `npm run db:setup` has to
    // be safe to run against a database that already holds seed data.
    await tx.ticket.upsert({
      where: { tenantId_reference: { tenantId: tenant.id, reference: "TKT-0001" } },
      update: {},
      create: {
        tenantId: tenant.id,
        reference: "TKT-0001",
        subject: "No internet since morning",
        description: "Subscriber on ACC-0001 reports total loss of connectivity.",
        status: "open",
        priority: "high",
      },
    });
  });

  console.log("\nDone. Sign in with:");
  console.log("  admin@demo.co.ke      / demo1234   (admin)");
  console.log("  tech@demo.co.ke       / demo1234   (technician)");
  console.log("  accounts@demo.co.ke   / demo1234   (accountant)");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
