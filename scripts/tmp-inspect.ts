import { withTenant } from "../lib/db";

const TENANT = process.env.DEMO_TENANT_ID ?? "";

async function main() {
  const prismaTenant = await (
    await import("../lib/db")
  ).getPrisma().tenant.findMany({ select: { id: true, slug: true, name: true } });
  console.log("tenants:", prismaTenant);
  const tenant = prismaTenant.find((t) => t.slug === "demo-isp");
  if (!tenant) throw new Error("no demo tenant");
  await withTenant(tenant.id, async (tx) => {
    const subs = await tx.subscription.findMany({
      include: { plan: true, customer: true },
      orderBy: { cycleAnchor: "asc" },
    });
    console.log("--- subscriptions:", subs.length);
    for (const s of subs) {
      console.log(
        [
          s.customer.accountNumber,
          s.customer.fullName,
          s.plan.name,
          s.status,
          s.isTrial ? "trial" : "",
          s.accessType,
          s.connectionType,
          s.cycleAnchor.toISOString().slice(0, 10),
          s.currentPeriodStart.toISOString().slice(0, 10),
          s.currentPeriodEnd.toISOString().slice(0, 10),
          s.endedAt ? s.endedAt.toISOString().slice(0, 10) : "",
          Number(s.plan.priceMinor),
          Number(s.plan.dataCapBytes),
        ].join(" | "),
      );
    }

    const invoices = await tx.invoice.findMany({ orderBy: { dueAt: "asc" } });
    console.log("--- invoices:", invoices.length);
    for (const i of invoices) {
      console.log(
        [
          i.number,
          i.status,
          Number(i.totalMinor),
          i.issuedAt.toISOString().slice(0, 10),
          i.dueAt.toISOString().slice(0, 10),
          i.paidAt ? i.paidAt.toISOString().slice(0, 10) : "",
        ].join(" | "),
      );
    }

    const payments = await tx.paymentIntent.findMany({ orderBy: { createdAt: "asc" } });
    console.log("--- payments:", payments.length);
    for (const p of payments) {
      console.log(
        [
          p.status,
          Number(p.amountMinor),
          p.createdAt.toISOString().slice(0, 10),
          p.settledAt ? p.settledAt.toISOString().slice(0, 10) : "",
        ].join(" | "),
      );
    }

    const usage = await tx.usageRollup.findMany({ orderBy: { periodStart: "asc" } });
    console.log("--- usage rollups:", usage.length);
    for (const u of usage) {
      console.log(
        [
          u.username,
          u.periodStart.toISOString().slice(0, 10),
          u.periodEnd.toISOString().slice(0, 10),
          Number(u.inputOctets),
          Number(u.outputOctets),
          u.sessionSeconds,
        ].join(" | "),
      );
    }

    const vouchers = await tx.voucher.findMany({ orderBy: { createdAt: "asc" } });
    console.log("--- vouchers:", vouchers.length);
    for (const v of vouchers) {
      console.log(
        [
          v.code,
          v.status,
          Number(v.priceMinor),
          v.accessType,
          v.createdAt.toISOString().slice(0, 10),
          v.usedAt ? v.usedAt.toISOString().slice(0, 10) : "",
          v.expiresAt.toISOString().slice(0, 10),
        ].join(" | "),
      );
    }

    const plans = await tx.plan.findMany();
    console.log("--- plans:");
    for (const p of plans) {
      console.log(
        [p.name, Number(p.priceMinor), Number(p.dataCapBytes), p.downloadKbps, p.uploadKbps, p.isHotspot].join(" | "),
      );
    }

    const nas = await tx.nasDevice.findMany();
    console.log("--- nas:", nas.map((n) => `${n.nasName} ${n.wiringStatus} ${n.lastVerifiedAt?.toISOString() ?? "never"}`).join(" ;; "));
    const sites = await tx.site.findMany();
    console.log("--- sites:", sites.map((s) => `${s.name} ${s.region ?? ""} ${s.isActive}`).join(" ;; "));
    const tenantRow = await tx.tenant.findFirst();
    console.log("--- tenant:", tenantRow?.name, tenantRow?.slug);
  });
}

void TENANT;
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
