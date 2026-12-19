import { requireStaff } from "@/lib/auth";
import { listPlans, listNasDevices, listSites } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { SubscriberForm } from "@/components/subscriber-form";
import { PanelProblem } from "@/components/panel-status";
import { loadTogether } from "@/lib/safe-load";
import { TRIAL_DAYS } from "@/lib/billing/trial";

export const dynamic = "force-dynamic";

export default async function NewSubscriberPage({ searchParams }: { searchParams: Promise<{ accessType?: string }> }) {
  const { accessType } = await searchParams;
  const fixedAccessType = accessType === "pppoe" || accessType === "hotspot" ? accessType : undefined;
  const session = await requireStaff("/dashboard/subscribers/new");
  const loaded = await loadTogether([
    listPlans(session),
    listSites(session),
    listNasDevices(session),
  ] as const);

  const header = (
    <PageHeader
      title="Add subscriber"
      description="Create a customer and put them on service"
    />
  );

  if (!loaded.ok) {
    return (
      <>
        {header}
        <PanelProblem label="Add subscriber" />
      </>
    );
  }

  const [plans, sites, devices] = loaded.value;

  // The next number in the operator's series, so the field is filled in
  // rather than typed. An operator adding fifty subscribers in an
  // afternoon should be typing names and phone numbers.
  const last = await withTenant(session.tenantId, (tx) =>
    tx.customer.findFirst({
      where: {
        tenantId: session.tenantId,
        accountNumber: { startsWith: "ACC-" },
      },
      orderBy: { accountNumber: "desc" },
      select: { accountNumber: true },
    }),
  );
  const lastNumber = Number.parseInt(
    (last?.accountNumber ?? "ACC-0000").replace("ACC-", ""),
    10,
  );
  const nextAccountNumber = `ACC-${String(
    (Number.isFinite(lastNumber) ? lastNumber : 0) + 1,
  ).padStart(4, "0")}`;

  return (
    <>
      {header}

      <div className="max-w-3xl">
        <SubscriberForm
          trialDays={TRIAL_DAYS}
          fixedAccessType={fixedAccessType}
          nextAccountNumber={nextAccountNumber}
          plans={plans.map((p) => ({
            id: p.id,
            name: p.name,
            priceMinor: Number(p.priceMinor),
          }))}
          sites={sites.map((site) => ({
            id: site.id,
            name: site.name,
            region: site.region,
          }))}
          routers={devices.map((device) => ({
            id: device.id,
            name: device.name,
          }))}
        />
      </div>
    </>
  );
}
