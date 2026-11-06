/**
 * Demo seed data.
 *
 * THIS IS DEMO DATA AND IT IS NOT PART OF THE INSTALL.
 *
 * `pnpm db:setup` does not run this. A new deployment comes up with an
 * empty database and no operator in it, because a demo operator in a
 * database that is about to be shown to prospects is worse than an empty
 * one. The chart of accounts and the starter packages every operator needs
 * are made when they sign up — see lib/tenant/bootstrap.ts — so nothing
 * has to be seeded for the platform to work.
 *
 * What this file makes is an operator called "Demo Broadband Ltd" with
 * eight subscribers, a router, a ticket and a voucher, so that a developer
 * can see every screen with content in it.
 *
 * To remove it afterwards:
 *
 *   node scripts/remove-demo-data.mjs --yes
 *
 * Safe to run repeatedly — it is an upsert, keyed by the demo tenant's
 * own identifiers.
 *
 *   pnpm db:seed:demo
 */

import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../lib/auth";
import { advancePeriod } from "../lib/billing/proration";
import { encryptSecret, secretContext } from "../lib/crypto";
import { STARTER_PLANS } from "../lib/tenant/bootstrap";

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
    // The starter packages, from the one place they are defined. The seed
    // used to carry its own copy of this list, which meant the demo
    // operator and a self-service signup could end up with different
    // packages — and the hotspot packet was on one list and not the other.
    const planDefs = STARTER_PLANS.map((plan) => ({
      name: plan.name,
      slug: plan.slug,
      priceMinor: plan.priceMinor,
      downloadKbps: plan.downloadKbps,
      uploadKbps: plan.uploadKbps,
      dataCapBytes: plan.dataCapBytes,
      radiusGroup: plan.radiusGroup,
      description: plan.description ?? plan.name,
      isHotspot: plan.isHotspot ?? false,
    }));

    const plans = [];
    for (const p of planDefs) {
      plans.push(
        await tx.plan.upsert({
          where: { tenantId_slug: { tenantId: tenant.id, slug: p.slug } },
          update: { isHotspot: p.isHotspot, description: p.description },
          create: {
            tenantId: tenant.id,
            name: p.name,
            slug: p.slug,
            description: p.description,
            priceMinor: p.priceMinor,
            downloadKbps: p.downloadKbps,
            uploadKbps: p.uploadKbps,
            dataCapBytes: p.dataCapBytes,
            radiusGroup: p.radiusGroup,
            isHotspot: p.isHotspot,
          },
        }),
      );
    }
    console.log(`  plans: ${plans.length}`);

    // --- Sites --------------------------------------------------------------
    //
    // A site is a town or an estate: the thing an operator says when they
    // say "the service in Westlands is down". The per-site numbers, the
    // per-site revenue and the per-site router list all roll up from here,
    // so a demo operator with no sites cannot see any of that.
    const siteDefs = [
      { name: "Westlands", code: "WTL", region: "Nairobi", address: "Westlands, Nairobi" },
      { name: "Karen", code: "KAR", region: "Nairobi", address: "Karen, Nairobi" },
      { name: "Nakuru Town", code: "NKU", region: "Nakuru", address: "Central, Nakuru" },
    ];

    const sites = [];
    for (const site of siteDefs) {
      sites.push(
        await tx.site.upsert({
          where: { tenantId_code: { tenantId: tenant.id, code: site.code } },
          update: { name: site.name, region: site.region },
          create: {
            tenantId: tenant.id,
            name: site.name,
            code: site.code,
            region: site.region,
            address: site.address,
          },
        }),
      );
    }
    console.log(`  sites: ${sites.length}`);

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
          accessType: "pppoe",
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

    // Give every demo subscription a site and a connection type, including
    // the ones a previous run of the seed already created. The site is what
    // makes the per-town numbers exact, and the connection type is what the
    // network page filters on — a demo operator who cannot see either is
    // looking at an empty feature.
    const demoSubscriptions = await tx.subscription.findMany({
      where: { tenantId: tenant.id },
      select: { id: true, siteId: true },
    });
    let placed = 0;
    for (const subscription of demoSubscriptions) {
      if (subscription.siteId) continue;
      await tx.subscription.update({
        where: { id: subscription.id },
        data: {
          siteId: sites[placed % sites.length]?.id ?? null,
          connectionType: placed % 4 === 0 ? "wireless" : "fiber",
        },
      });
      placed++;
    }
    console.log(`  subscriptions classified: ${placed}`);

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
      update: { siteId: sites[0]?.id ?? null },
      create: {
        tenantId: tenant.id,
        name: "Edge PPPoE 01",
        nasName: "10.44.0.2",
        shortName: "edge-pppoe-01",
        vendor: "mikrotik",
        radiusSecret: demoSecret,
        coaPort: 3799,
        siteId: sites[0]?.id ?? null,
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
