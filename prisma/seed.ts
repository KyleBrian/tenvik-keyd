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
 * What this file makes is an operator called "Riverside Broadband Ltd":
 * twenty-one subscribers over six months (seventeen paying, one on trial,
 * one suspended, two who have left), three routers in three different
 * states, a shelf of hotspot vouchers, a ticket, a set of usage records —
 * and a billed month, with seventeen invoices, sixteen payments and a
 * balanced ledger.
 *
 * The month is the point. A demo that stops at the subscribers leaves
 * every screen about money empty, and this is a billing platform: the
 * money screens are the ones a reviewer is here to see. So the month is
 * billed with the platform's own billing code, in `demo-month.ts`, and the
 * numbers the marketing site quotes are read off it.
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
import { billDemoMonth } from "./demo-month";
import { withTenant } from "../lib/db";

const prisma = new PrismaClient();

const TENANT_SLUG = "demo-isp";
const TRIAL_DAYS = 14;

async function main() {
  console.log("Seeding demo operator...");

  const passwordHash = await hashPassword("demo1234");

  const tenant = await prisma.tenant.upsert({
    where: { slug: TENANT_SLUG },
    // The name is updated too, so an operator who was seeded under an
    // earlier name gets the current one without a manual fix.
    update: { name: "Riverside Broadband Ltd" },
    create: {
      name: "Riverside Broadband Ltd",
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
    //
    // SEVENTEEN PAYING SUBSCRIBERS, ONE TRIAL, ONE SUSPENDED.
    //
    // The mix is chosen so the monthly recurring revenue divides evenly by
    // the number of paying subscribers: KES 34,000 across seventeen is
    // exactly KES 2,000 a subscriber. A figure that divides evenly is a
    // figure the marketing site can quote, and a quote that does not add up
    // is the one thing this product exists to stop.
    //
    // One business line, five home lines on the faster package, eleven on
    // the slower one, a trial that has not converted, a subscriber who was
    // suspended for not paying, and two who have left.
    //
    // The join dates run back six months on purpose. A subscriber list
    // where everybody joined in the same week is a list that cannot show
    // what a growth chart is for.
    const subscriberDefs: Array<{
      account: string;
      name: string;
      phone: string;
      plan: string;
      daysAgo: number;
      status?: string;
      endedDaysAgo?: number;
    }> = [
      { account: "ACC-0001", name: "Grace Wanjiru", phone: "254712345001", plan: "business-20mbps", daysAgo: 172 },
      { account: "ACC-0002", name: "Peter Mwangi", phone: "254712345002", plan: "home-10mbps", daysAgo: 156 },
      { account: "ACC-0003", name: "Sarah Njeri", phone: "254712345003", plan: "home-10mbps", daysAgo: 141 },
      { account: "ACC-0004", name: "Kevin Otieno", phone: "254712345004", plan: "home-10mbps", daysAgo: 127 },
      { account: "ACC-0005", name: "Mercy Achieng", phone: "254712345005", plan: "home-10mbps", daysAgo: 112 },
      { account: "ACC-0006", name: "Daniel Kimani", phone: "254712345006", plan: "home-10mbps", daysAgo: 98 },
      { account: "ACC-0007", name: "Lydia Chebet", phone: "254712345007", plan: "home-5mbps", daysAgo: 84 },
      { account: "ACC-0008", name: "Joseph Mutua", phone: "254712345008", plan: "home-5mbps", daysAgo: 71 },
      { account: "ACC-0009", name: "Faith Chepkoech", phone: "254712345009", plan: "home-5mbps", daysAgo: 59 },
      { account: "ACC-0010", name: "Brian Kimathi", phone: "254712345010", plan: "home-5mbps", daysAgo: 47 },
      { account: "ACC-0011", name: "Alice Wambui", phone: "254712345011", plan: "home-5mbps", daysAgo: 36 },
      { account: "ACC-0012", name: "Dennis Kariuki", phone: "254712345012", plan: "home-5mbps", daysAgo: 27 },
      { account: "ACC-0013", name: "Esther Wafula", phone: "254712345013", plan: "home-5mbps", daysAgo: 20 },
      { account: "ACC-0014", name: "Samuel Kiplagat", phone: "254712345014", plan: "home-5mbps", daysAgo: 14 },
      { account: "ACC-0015", name: "Caroline Muthoni", phone: "254712345015", plan: "home-5mbps", daysAgo: 9 },
      { account: "ACC-0016", name: "Michael Ochieng", phone: "254712345016", plan: "home-5mbps", daysAgo: 6 },
      { account: "ACC-0017", name: "Hawa Abdi", phone: "254712345017", plan: "home-5mbps", daysAgo: 2 },
      { account: "ACC-0018", name: "Joseph Kamau", phone: "254712345018", plan: "free-trial", daysAgo: 3 },
      { account: "ACC-0019", name: "Eunice Wangari", phone: "254712345019", plan: "home-5mbps", daysAgo: 88, status: "suspended" },
      { account: "ACC-0020", name: "Winnie Achieng", phone: "254712345020", plan: "home-5mbps", daysAgo: 133, status: "cancelled", endedDaysAgo: 26 },
      { account: "ACC-0021", name: "Robert Njogu", phone: "254712345021", plan: "home-10mbps", daysAgo: 149, status: "cancelled", endedDaysAgo: 51 },
    ];

    const now = new Date();
    const planBySlug = new Map(plans.map((pl) => [pl.slug, pl]));

    /**
     * When the subscription stopped, if it stopped.
     *
     * A cancelled subscriber ended on the day they left. A suspended one
     * ended when the suspension started. Both are dates the console shows,
     * and both are dates the demo would be lying about if they were left
     * empty.
     */
    const endedAt = (def: { status?: string; endedDaysAgo?: number }): Date | null => {
      if (def.endedDaysAgo !== undefined) {
        return new Date(now.getTime() - def.endedDaysAgo * 86400000);
      }
      if (def.status === "suspended") {
        return new Date(now.getTime() - 5 * 86400000);
      }
      return null;
    };

    let created = 0;
    for (const def of subscriberDefs) {
      const plan = planBySlug.get(def.plan);
      if (!plan) {
        throw new Error(`The demo subscriber ${def.account} wants a plan that does not exist: ${def.plan}`);
      }

      const isTrial = plan.priceMinor === 0n;
      const startedAt = new Date(now.getTime() - def.daysAgo * 86400000);
      const stoppedAt = endedAt(def);
      // A subscriber who has left was last served in the month they left,
      // so their period ends when they went — not on a date in the future.
      const { start, end } =
        stoppedAt !== null && def.status === "cancelled"
          ? {
              start: new Date(stoppedAt.getTime() - 30 * 86400000),
              end: stoppedAt,
            }
          : advancePeriod(startedAt, "month");
      const radiusUsername = def.account.toLowerCase().replace(/[^a-z0-9]/g, "");

      // The customer is an upsert, so a re-seed moves a subscriber to the
      // right plan rather than leaving the old one behind.
      const customer = await tx.customer.upsert({
        where: { tenantId_accountNumber: { tenantId: tenant.id, accountNumber: def.account } },
        update: { fullName: def.name, phone: def.phone, status: def.status === "suspended" ? "suspended" : "active" },
        create: {
          tenantId: tenant.id,
          accountNumber: def.account,
          fullName: def.name,
          phone: def.phone,
          email: `${def.account.toLowerCase()}@example.co.ke`,
          status: def.status === "suspended" ? "suspended" : "active",
        },
      });

      // So is the subscription. The radius username is the natural key —
      // it is unique per tenant, and it never changes for a subscriber.
      await tx.subscription.upsert({
        where: { tenantId_radiusUsername: { tenantId: tenant.id, radiusUsername } },
        update: {
          planId: plan.id,
          status: def.status ?? "active",
          cycleAnchor: startedAt,
          currentPeriodStart: start,
          currentPeriodEnd: end,
          isTrial,
          endedAt: stoppedAt,
        },
        create: {
          tenantId: tenant.id,
          customerId: customer.id,
          planId: plan.id,
          accessType: "pppoe",
          status: def.status ?? "active",
          cycleAnchor: startedAt,
          currentPeriodStart: start,
          currentPeriodEnd: end,
          radiusUsername,
          isTrial,
          trialEndsAt: isTrial
            ? new Date(startedAt.getTime() + TRIAL_DAYS * 86400000)
            : null,
          trialAutoConvert: isTrial,
          autoRenew: true,
          endedAt: stoppedAt,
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
      orderBy: { radiusUsername: "asc" },
      select: { id: true, siteId: true, radiusUsername: true, status: true },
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

    // --- Subscriber access --------------------------------------------------
    //
    // What the platform has pushed to the router for each subscriber, and
    // what happened when it did.
    //
    // Most of them are working. Two are waiting. One failed. One has
    // drifted — the router and the platform disagree — and that is the one
    // an operator most needs to see, because nothing about it is obvious
    // from the subscriber list.
    const provisionStates: Array<{
      state: string;
      error?: string;
    }> = [
      { state: "applied" },
      { state: "applied" },
      { state: "applied" },
      { state: "applied" },
      { state: "applied" },
      { state: "applied" },
      { state: "applied" },
      { state: "applied" },
      { state: "applied" },
      { state: "applied" },
      { state: "applied" },
      { state: "applied" },
      { state: "applied" },
      { state: "pending" },
      { state: "pending" },
      { state: "failed", error: "The router refused the secret: invalid attribute" },
      { state: "drifted" },
    ];

    let provisioned = 0;
    for (const [index, subscription] of demoSubscriptions.entries()) {
      const definition = provisionStates[index % provisionStates.length]!;
      await tx.radiusProvision.upsert({
        where: { subscriptionId: subscription.id },
        update: {
          state: definition.state,
          lastError: definition.error ?? null,
          appliedAt:
            definition.state === "applied"
              ? new Date(now.getTime() - (index + 1) * 3600000)
              : null,
          attempts: definition.state === "failed" ? 3 : 1,
        },
        create: {
          tenantId: tenant.id,
          subscriptionId: subscription.id,
          state: definition.state,
          lastError: definition.error ?? null,
          appliedAt:
            definition.state === "applied"
              ? new Date(now.getTime() - (index + 1) * 3600000)
              : null,
          attempts: definition.state === "failed" ? 3 : 1,
          attributes: {
            "Mikrotik-Group": subscription.status === "suspended" ? "suspended" : "active",
          },
        },
      });
      provisioned++;
    }
    console.log(`  subscriber access: ${provisioned}`);

    // --- Hotspot vouchers ---------------------------------------------------
    //
    // A shelf of codes, some redeemed, one expired, one disabled.
    //
    // The voucher screen is where a walk-in customer is served, and an
    // empty shelf is a screen that has never been used. The codes here are
    // real codes on a real plan, so the sales figures on the dashboard have
    // something to add up.
    const hotspotPlan = planBySlug.get("hotspot-daily");
    if (!hotspotPlan) {
      throw new Error("The demo operator has no hotspot plan to sell vouchers on");
    }

    const voucherStates: Array<{
      status: string;
      expiresInDays: number;
      used: boolean;
    }> = [
      { status: "unused", expiresInDays: 30, used: false },
      { status: "unused", expiresInDays: 30, used: false },
      { status: "unused", expiresInDays: 30, used: false },
      { status: "unused", expiresInDays: 14, used: false },
      { status: "unused", expiresInDays: 7, used: false },
      { status: "active", expiresInDays: 25, used: true },
      { status: "active", expiresInDays: 18, used: true },
      { status: "active", expiresInDays: 4, used: true },
      { status: "expired", expiresInDays: -3, used: false },
      { status: "disabled", expiresInDays: 20, used: false },
    ];

    let vouchersMade = 0;
    for (const [index, definition] of voucherStates.entries()) {
      const code = `HSB-${String(index + 1).padStart(4, "0")}-${String(1000 + index * 37)}`;
      await tx.voucher.upsert({
        where: { tenantId_code: { tenantId: tenant.id, code } },
        update: { status: definition.status },
        create: {
          tenantId: tenant.id,
          code,
          planId: hotspotPlan.id,
          radiusUsername: `hsb${String(index + 1).padStart(4, "0")}`,
          priceMinor: hotspotPlan.priceMinor,
          currency: "KES",
          status: definition.status,
          accessType: "hotspot",
          expiresAt: new Date(now.getTime() + definition.expiresInDays * 86400000),
          usedAt: definition.used ? new Date(now.getTime() - (index + 1) * 3600000) : null,
        },
      });
      vouchersMade++;
    }
    console.log(`  hotspot vouchers: ${vouchersMade}`);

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

    // --- Routers ------------------------------------------------------------
    //
    // Three of them, and they are in three different states: one wired and
    // checked an hour ago, one wired and checked yesterday, and one that
    // was registered and never brought up.
    //
    // A network page with a single router in it cannot show an operator
    // what the page is for. The page is for the difference between "wired"
    // and "not wired", and that difference needs more than one row.
    const routers = [
      {
        nasName: "10.44.0.2",
        name: "Edge PPPoE 01",
        shortName: "edge-pppoe-01",
        siteIndex: 0,
        wiringStatus: "wired",
        ipAddress: "10.44.0.2",
        verifiedHoursAgo: 1,
      },
      {
        nasName: "10.44.4.2",
        name: "Edge PPPoE 02",
        shortName: "edge-pppoe-02",
        siteIndex: 1,
        wiringStatus: "wired",
        ipAddress: "10.44.4.2",
        verifiedHoursAgo: 27,
      },
      {
        nasName: "10.44.9.2",
        name: "Edge PPPoE 03",
        shortName: "edge-pppoe-03",
        siteIndex: 2,
        wiringStatus: "unknown",
        ipAddress: null as string | null,
        verifiedHoursAgo: null as number | null,
      },
    ];

    for (const router of routers) {
      await tx.nasDevice.upsert({
        where: { tenantId_nasName: { tenantId: tenant.id, nasName: router.nasName } },
        update: {
          wiringStatus: router.wiringStatus,
          ipAddress: router.ipAddress,
          lastVerifiedAt:
            router.verifiedHoursAgo === null
              ? null
              : new Date(now.getTime() - router.verifiedHoursAgo * 3600000),
          siteId: sites[router.siteIndex]?.id ?? null,
        },
        create: {
          tenantId: tenant.id,
          name: router.name,
          nasName: router.nasName,
          shortName: router.shortName,
          vendor: "mikrotik",
          radiusSecret: demoSecret,
          coaPort: 3799,
          wiringStatus: router.wiringStatus,
          ipAddress: router.ipAddress,
          lastVerifiedAt:
            router.verifiedHoursAgo === null
              ? null
              : new Date(now.getTime() - router.verifiedHoursAgo * 3600000),
          siteId: sites[router.siteIndex]?.id ?? null,
        },
      });
    }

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

  // --- The month ------------------------------------------------------------
  //
  // Outside the setup transaction, and after it has committed.
  //
  // The billing run opens its own transaction and takes an advisory lock,
  // so it cannot run inside another one that is still holding rows. And it
  // has to see the subscriptions the setup transaction just wrote, which a
  // second transaction cannot do until the first one commits.
  //
  // This is the platform's own billing code doing the work: the same
  // `generateInvoices` a scheduled run uses, and the same `postPayment`
  // that posts a settled receipt to the ledger. If the demo month works,
  // the billing loop works.
  console.log("\nBilling the demo month...");
  const month = await billDemoMonth(prisma, tenant.id, new Date());
  console.log(`  invoices: ${month.invoices}`);
  console.log(`  settled: ${month.settled}`);
  console.log(
    `  billed: KES ${(Number(month.billedMinor) / 100).toLocaleString("en-KE")}` +
      `  collected: KES ${(Number(month.collectedMinor) / 100).toLocaleString("en-KE")}` +
      `  owing: KES ${(Number(month.outstandingMinor) / 100).toLocaleString("en-KE")}`,
  );

  // --- Sessions -------------------------------------------------------------
  //
  // The sessions are what "online" and "seen" are made of.
  //
  // Without them the subscriber screen can only ever say "offline" and
  // "dormant" for everybody, which is not a fact about the operator — it
  // is a fact about an empty table. So the demo has sessions: a history
  // over the past six months, and four live ones right now.
  //
  // One of the live ones has moved no bytes at all. That is the state an
  // ISP gets most calls about — the line is up, the router is working,
  // and the customer has no internet — and it is invisible in any list of
  // active subscriptions.
  await withTenant(tenant.id, async (tx) => {
    const now = new Date();

    // The demo's sessions are cleared first, so a second run replaces them
    // instead of piling a second copy on top of the first.
    await tx.networkSessionLog.deleteMany({ where: { tenantId: tenant.id } });

    const subs = await tx.subscription.findMany({
      where: { tenantId: tenant.id, isTrial: false },
      orderBy: { radiusUsername: "asc" },
    });

    const liveCount = Math.min(4, subs.length);
    let made = 0;

    for (const [index, sub] of subs.entries()) {
      const isLive = index < liveCount;
      // The one live session with nothing on it.
      const silent = isLive && index === liveCount - 1;

      // A history: a session every few days over the last six months.
      const sessions = 6 - (index % 4);
      for (let n = 0; n < sessions; n++) {
        const startedAt = new Date(
          now.getTime() - (3 + index * 3 + n * 11) * 86400000,
        );
        const seconds = 1800 + ((index * 37 + n * 53) % 5400);
        await tx.networkSessionLog.create({
          data: {
            tenantId: tenant.id,
            subscriberId: sub.id,
            accessType: "pppoe",
            macAddress: `64:3F:58:${String(index).padStart(2, "0")}:${String(n).padStart(2, "0")}:1A`,
            ipAddress: `10.255.${Math.floor(index / 250)}.${(index % 250) + 2}`,
            username: sub.radiusUsername,
            bytesIn: BigInt(120000000 + index * 9000000 + n * 3000000),
            bytesOut: BigInt(40000000 + index * 4000000 + n * 1500000),
            seconds: BigInt(seconds),
            startedAt,
            endedAt: new Date(startedAt.getTime() + seconds * 1000),
          },
        });
        made++;
      }

      if (isLive) {
        const startedAt = new Date(now.getTime() - (index + 1) * 7 * 60000);
        await tx.networkSessionLog.create({
          data: {
            tenantId: tenant.id,
            subscriberId: sub.id,
            accessType: "pppoe",
            macAddress: `64:3F:58:${String(index).padStart(2, "0")}:FF:2B`,
            ipAddress: `10.255.9.${(index % 250) + 2}`,
            username: sub.radiusUsername,
            bytesIn: silent ? 0n : BigInt(24000000 + index * 1500000),
            bytesOut: silent ? 0n : BigInt(9000000 + index * 700000),
            seconds: silent ? 0n : BigInt(2400 + index * 300),
            startedAt,
            // No end: the session is still open.
            endedAt: null,
          },
        });
        made++;
      }
    }
    console.log(`  network sessions: ${made}`);
  });

  // --- Usage ----------------------------------------------------------------
  //
  // The usage screen reads from the rollups, and the rollups are built from
  // RADIUS accounting. A demo with no rollups has a usage screen with
  // nothing on it, which is the same problem as the money screens had.
  await withTenant(tenant.id, async (tx) => {
    const subs = await tx.subscription.findMany({
      where: { tenantId: tenant.id, isTrial: false },
      orderBy: { radiusUsername: "asc" },
    });

    let rollups = 0;
    for (const [index, sub] of subs.entries()) {
      // The volume is deliberately uneven — one heavy user, most of them
      // light — because a usage screen where every row is the same tells
      // the reader nothing.
      const gigabytes = 3n + BigInt((index * 7) % 60);
      const existing = await tx.usageRollup.findFirst({
        where: { subscriptionId: sub.id },
      });
      if (existing) continue;

      const periodEnd = new Date();
      const periodStart = new Date(periodEnd.getTime() - 30 * 86400000);

      await tx.usageRollup.create({
        data: {
          tenantId: tenant.id,
          subscriptionId: sub.id,
          username: sub.radiusUsername,
          periodStart,
          periodEnd,
          inputOctets: gigabytes * 1024n * 1024n * 1024n * 3n,
          outputOctets: gigabytes * 1024n * 1024n * 1024n,
          sessionSeconds: 3600 * (6 + (index % 20)),
        },
      });
      rollups++;
    }
    console.log(`  usage rollups: ${rollups}`);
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
