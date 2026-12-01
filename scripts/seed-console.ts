/**
 * Seed the console with something that looks like a real operator's book.
 *
 * The redesign has to be judged against content, not against a wireframe:
 * a page that only looks right when it is empty is not a page that looks
 * right. So this seeds a tenant, a few sites, a price list, and a spread
 * of subscribers in every state the console knows about — online, active,
 * dormant, expiring, expired, trial, suspended, staff.
 *
 *   npx tsx scripts/seed-console.ts
 */

import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../lib/auth";
import { withTenant } from "../lib/db";

const prisma = new PrismaClient();

const DAY = 86_400_000;
const now = new Date();

function daysFromNow(days: number): Date {
  return new Date(now.getTime() + days * DAY);
}

async function main() {
  if (process.env.NODE_ENV === "production" || process.env.ALLOW_DEMO_SEED !== "true") {
    throw new Error(
      "Demo records are disabled by default. Set ALLOW_DEMO_SEED=true only for an isolated development database.",
    );
  }

  const passwordHash = await hashPassword("Tenvik#2026");

  const tenant = await prisma.tenant.upsert({
    where: { slug: "riverside" },
    update: {},
    create: {
      name: "Riverside Broadband",
      slug: "riverside",
      kraPin: "P051234567X",
    },
  });

  // The credential lives on the IDENTITY now, and the identity owns the
  // membership. The staff row is the authorisation record inside the
  // organisation; it is written alongside the membership, because a
  // staff row without a membership is an organisation the sign-in flow
  // does not know about.
  const identity = await prisma.identity.upsert({
    where: { email: "operator@riverside.co.ke" },
    update: {},
    create: {
      email: "operator@riverside.co.ke",
      fullName: "Amina Otieno",
      phone: "+254712000111",
      passwordHash,
      emailVerifiedAt: now,
    },
  });

  await prisma.tenantMembership.upsert({
    where: {
      identityId_tenantId: { identityId: identity.id, tenantId: tenant.id },
    },
    update: { role: "admin", status: "active" },
    create: {
      identityId: identity.id,
      tenantId: tenant.id,
      role: "admin",
      status: "active",
      lastUsedAt: now,
    },
  });

  const staff = await prisma.staffUser.upsert({
    where: { id: (await prisma.staffUser.findFirst({
      where: { tenantId: tenant.id, email: "operator@riverside.co.ke" },
    }))?.id ?? "00000000-0000-0000-0000-000000000000" },
    update: {},
    create: {
      tenantId: tenant.id,
      identityId: identity.id,
      email: "operator@riverside.co.ke",
      fullName: "Amina Otieno",
      role: "admin",
      phone: "+254712000111",
    },
  });

  // Everything below belongs to one organisation, so it is written INSIDE
  // that organisation's context.
  //
  // This is not decoration. The row-level security on the business tables
  // is FORCED, so a write outside a tenant context matches no rows and the
  // database refuses it outright:
  //
  //     ERROR: new row violates row-level security policy for table "sites"
  //
  // The script used to write all of it on a bare client and it stopped
  // working the moment the policies were forced — which is the point of
  // forcing them. A script that writes outside the context is a script
  // that is not part of the platform.
  const subscriberCount = await withTenant(tenant.id, async (tx) => {
  const siteRows = await Promise.all(
    [
      { name: "Westlands", code: "WST", region: "Nairobi" },
      { name: "Kilimani", code: "KLM", region: "Nairobi" },
      { name: "Mombasa Road", code: "MBS", region: "Nairobi" },
    ].map((s) =>
      tx.site.upsert({
        where: { tenantId_code: { tenantId: tenant.id, code: s.code } },
        update: {},
        create: { tenantId: tenant.id, ...s },
      }),
    ),
  );

  const planRows = await Promise.all(
    [
      { name: "Home 5 Mbps", slug: "home-5", priceMinor: 150000n, down: 5000, up: 1000, cap: 50n * 1024n * 1024n * 1024n },
      { name: "Home 10 Mbps", slug: "home-10", priceMinor: 250000n, down: 10000, up: 2000, cap: 100n * 1024n * 1024n * 1024n },
      { name: "Business 20 Mbps", slug: "biz-20", priceMinor: 500000n, down: 20000, up: 5000, cap: 250n * 1024n * 1024n * 1024n },
      { name: "Business 50 Mbps", slug: "biz-50", priceMinor: 900000n, down: 50000, up: 10000, cap: 500n * 1024n * 1024n * 1024n },
      { name: "Hotspot Voucher", slug: "hotspot", priceMinor: 5000n, down: 2000, up: 2000, cap: 5n * 1024n * 1024n * 1024n, hotspot: true },
    ].map(async (p) =>
      tx.plan.upsert({
        where: { tenantId_slug: { tenantId: tenant.id, slug: p.slug } },
        update: {},
        create: {
          tenantId: tenant.id,
          name: p.name,
          slug: p.slug,
          priceMinor: p.priceMinor,
          downloadKbps: p.down,
          uploadKbps: p.up,
          dataCapBytes: p.cap,
          radiusGroup: p.hotspot ? "hotspot" : "default",
          isHotspot: p.hotspot ?? false,
        },
      }),
    ),
  );

  const business = planRows.find((p) => p.slug === "biz-20")!;
  const home = planRows.find((p) => p.slug === "home-10")!;
  const cheap = planRows.find((p) => p.slug === "home-5")!;

  const people = [
    { full: "Grace Wanjiru", first: "Grace", last: "Wanjiru", phone: "254712345001", site: 0, plan: business, state: "active", days: 11 },
    { full: "Brian Otieno", first: "Brian", last: "Otieno", phone: "254712345002", site: 1, plan: home, state: "active", days: 26 },
    { full: "Carol Njeri", first: "Carol", last: "Njeri", phone: "254712345003", site: 2, plan: home, state: "expiring", days: 3 },
    { full: "David Kimani", first: "David", last: "Kimani", phone: "254712345004", site: 0, plan: cheap, state: "expired", days: -4 },
    { full: "Esther Achieng", first: "Esther", last: "Achieng", phone: "254712345005", site: 1, plan: home, state: "trial", days: 9 },
    { full: "Faith Mbeki", first: "Faith", last: "Mbeki", phone: "254712345006", site: 2, plan: business, state: "suspended", days: 18 },
    { full: "George Kariuki", first: "George", last: "Kariuki", phone: "254712345007", site: 0, plan: cheap, state: "dormant", days: 40 },
    { full: "Halima Yusuf", first: "Halima", last: "Yusuf", phone: "254712345008", site: 1, plan: home, state: "active", days: 21 },
    { full: "Isaac Mutua", first: "Isaac", last: "Mutua", phone: "254712345009", site: 2, plan: business, state: "expiring", days: 6 },
    { full: "Joyce Wambui", first: "Joyce", last: "Wambui", phone: "254712345010", site: 0, plan: cheap, state: "active", days: 30 },
    { full: "Kevin Mwangi", first: "Kevin", last: "Mwangi", phone: "254712345011", site: 1, plan: home, state: "expired", days: -12 },
    { full: "Lucy Chebet", first: "Lucy", last: "Chebet", phone: "254712345012", site: 2, plan: business, state: "active", days: 14 },
  ];

  let counter = 0;
  for (const p of people) {
    counter++;
    const site = siteRows[p.site];
    const status =
      p.state === "expired"
        ? "expired"
        : p.state === "suspended"
          ? "suspended"
          : "active";
    const isTrial = p.state === "trial";

    const accountNumber = `ACC-${String(counter).padStart(4, "0")}`;
    const customer = await tx.customer.upsert({
      where: {
        tenantId_accountNumber: { tenantId: tenant.id, accountNumber },
      },
      update: {},
      create: {
        tenantId: tenant.id,
        accountNumber,
        fullName: p.full,
        firstName: p.first,
        lastName: p.last,
        phone: p.phone,
        email: `${p.first.toLowerCase()}.${p.last.toLowerCase()}@example.co.ke`,
        location: `${site.name}, Nairobi`,
        latitude: -1.2634 + counter * 0.001,
        longitude: 36.8085 + counter * 0.001,
        status: "active",
      },
    });

    const radiusUsername = `${p.first.toLowerCase()}.${p.last.toLowerCase()}`;
    const periodEnd = daysFromNow(p.days);

    const subscription = await tx.subscription.upsert({
      where: { id: (await tx.subscription.findFirst({
        where: { tenantId: tenant.id, radiusUsername },
      }))?.id ?? "00000000-0000-0000-0000-000000000000" },
      update: {},
      create: {
        tenantId: tenant.id,
        customerId: customer.id,
        planId: p.plan.id,
        siteId: site.id,
        status,
        suspendReason: p.state === "suspended" ? "operator_pause" : null,
        installedAt: daysFromNow(-(60 + counter * 11)),
        cycleAnchor: daysFromNow(-(60 + counter * 11)),
        currentPeriodStart: daysFromNow(p.days - 30),
        currentPeriodEnd: periodEnd,
        radiusUsername,
        radiusPassword: "vercel-secret",
        isTrial,
        trialEndsAt: isTrial ? daysFromNow(9) : null,
        autoRenew: p.state !== "expired",
      },
    });

    // An invoice, and a payment against it for the settled ones.
    const invoiceNumber = `INV-${String(2600 + counter)}`;
    const invoice = await tx.invoice.upsert({
      where: { tenantId_number: { tenantId: tenant.id, number: invoiceNumber } },
      update: {},
      create: {
        tenantId: tenant.id,
        customerId: customer.id,
        subscriptionId: subscription.id,
        number: invoiceNumber,
        status: p.state === "expired" ? "overdue" : "paid",
        issuedAt: daysFromNow(-30),
        dueAt: daysFromNow(-30),
        paidAt: p.state === "expired" ? null : daysFromNow(-29),
        subtotalMinor: p.plan.priceMinor,
        totalMinor: p.plan.priceMinor,
        amountPaidMinor: p.state === "expired" ? 0n : p.plan.priceMinor,
        lines: [
          {
            description: `${p.plan.name} — monthly`,
            quantity: 1,
            unitPriceMinor: Number(p.plan.priceMinor),
            totalMinor: Number(p.plan.priceMinor),
          },
        ],
      },
    });

    if (p.state !== "expired") {
      const receipt = `QJG${String(counter).padStart(6, "0")}`;
      const payment = await tx.paymentIntent.create({
        data: {
          tenantId: tenant.id,
          customerId: customer.id,
          subscriptionId: subscription.id,
          amountMinor: p.plan.priceMinor,
          phone: p.phone,
          status: "succeeded",
          mpesaReceiptNumber: receipt,
          settledAt: daysFromNow(-29),
          createdAt: daysFromNow(-29),
        },
      });
      await tx.paymentAllocation.create({
        data: {
          tenantId: tenant.id,
          customerId: customer.id,
          paymentIntentId: payment.id,
          invoiceId: invoice.id,
          amountMinor: p.plan.priceMinor,
          kind: "invoice",
          createdAt: daysFromNow(-29),
        },
      });
    }

    // A usage rollup so the network pages have something to draw.
    await tx.usageRollup.create({
      data: {
        tenantId: tenant.id,
        subscriptionId: subscription.id,
        username: radiusUsername,
        periodStart: daysFromNow(-30),
        periodEnd: daysFromNow(0),
        inputOctets: BigInt(2_000_000_000 + counter * 300_000_000),
        outputOctets: BigInt(9_000_000_000 + counter * 1_100_000_000),
        sessionSeconds: 3600 * (3 + counter),
      },
    });
  }

  // One staff account, so the "is staff" tag has a subject.
  const staffAccountNumber = "ACC-9001";
  await tx.customer.upsert({
    where: { tenantId_accountNumber: { tenantId: tenant.id, accountNumber: staffAccountNumber } },
    update: {},
    create: {
      tenantId: tenant.id,
      accountNumber: staffAccountNumber,
      fullName: "Amina Otieno",
      firstName: "Amina",
      lastName: "Otieno",
      phone: "254712000111",
      email: "operator@riverside.co.ke",
      location: "Westlands, Nairobi",
      status: "active",
      isStaff: true,
    },
  });

  return people.length + 1;
  });

  console.log("seeded", {
    tenant: tenant.slug,
    staff: staff.email,
    password: "Tenvik#2026",
    subscribers: subscriberCount,
  });
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
