import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { Card, Table, PageHeader, EmptyState, Badge } from "@/components/ui";
import { formatMoney } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * The subscribers at a site.
 *
 * Westlands has 340 PPPoE clients and 90 hotspot clients. The operator
 * needs to see the actual people, because the question behind the number
 * is always a question about a person: "who is at Westlands on the
 * 5 Mbps plan", "who has not renewed since March".
 *
 * So this is a list of rows, filterable by access type and by status,
 * and it names the customer.
 *
 * THE SITE IS A COLUMN, NOT A TEXT MATCH
 *
 * The site on a subscription is set by the operator or by the
 * provisioning job. It is not derived from the customer's address
 * string, because an address is a thing somebody typed and a
 * subscription is a thing the platform is responsible for.
 */
export default async function SiteSubscribersPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ accessType?: string; status?: string }>;
}) {
  const session = await requireStaff("/dashboard/sites");
  const { id } = await params;
  const query = await searchParams;

  const accessType =
    query.accessType === "pppoe" || query.accessType === "hotspot"
      ? query.accessType
      : null;
  const status = query.status ?? null;

  const [site, subscribers] = await withTenant(session.tenantId, async (tx) => {
    const siteRow = await tx.site.findFirst({
      where: { id, tenantId: session.tenantId },
      select: {
        id: true,
        name: true,
        code: true,
        region: true,
        timezone: true,
      },
    });

    if (!siteRow) return [null, []] as const;

    const rows = await tx.subscription.findMany({
      where: {
        tenantId: session.tenantId,
        siteId: id,
        ...(accessType ? { accessType } : {}),
        ...(status ? { status } : {}),
      },
      include: {
        customer: {
          select: { fullName: true, accountNumber: true, phone: true },
        },
        plan: {
          select: {
            name: true,
            priceMinor: true,
            downloadKbps: true,
            uploadKbps: true,
          },
        },
      },
      orderBy: [{ status: "asc" }, { currentPeriodEnd: "asc" }],
      take: 500,
    });

    return [siteRow, rows] as const;
  });

  if (!site) {
    return (
      <>
        <PageHeader title="Site not found" />
        <Card>
          <p className="text-sm text-zinc-400">
            That site does not exist in this organisation.
          </p>
        </Card>
      </>
    );
  }

  const pppoe = subscribers.filter((s) => s.accessType === "pppoe").length;
  const hotspot = subscribers.filter((s) => s.accessType === "hotspot").length;

  return (
    <>
      <PageHeader
        title={`${site.name} — subscribers`}
        description={`${site.code}${site.region ? ` · ${site.region}` : ""} · ${pppoe} PPPoE · ${hotspot} hotspot`}
      />

      <div className="mb-4 flex flex-wrap gap-1.5">
        <a
          href={`/dashboard/sites/${site.id}/subscribers`}
          className={`rounded-panel border px-3 py-1.5 text-xs font-medium transition-colors ${
            !accessType
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
              : "border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
          }`}
        >
          All
        </a>
        <a
          href={`/dashboard/sites/${site.id}/subscribers?accessType=pppoe`}
          className={`rounded-panel border px-3 py-1.5 text-xs font-medium transition-colors ${
            accessType === "pppoe"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
              : "border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
          }`}
        >
          PPPoE ({pppoe})
        </a>
        <a
          href={`/dashboard/sites/${site.id}/subscribers?accessType=hotspot`}
          className={`rounded-panel border px-3 py-1.5 text-xs font-medium transition-colors ${
            accessType === "hotspot"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
              : "border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
          }`}
        >
          Hotspot ({hotspot})
        </a>
      </div>

      <Card>
        {subscribers.length === 0 ? (
          <EmptyState message="No subscribers at this site match that filter." />
        ) : (
          <Table
            headers={[
              "Customer",
              "Plan",
              "Access",
              "Status",
              "Period ends",
              "Price",
            ]}
          >
            {subscribers.map((subscription) => {
              const days = Math.ceil(
                (subscription.currentPeriodEnd.getTime() - Date.now()) /
                  86400000,
              );

              return (
                <tr key={subscription.id}>
                  <td className="px-3 py-2">
                    <div className="text-zinc-200">
                      {subscription.customer.fullName}
                    </div>
                    <div className="font-mono text-[10px] text-zinc-500">
                      {subscription.customer.accountNumber}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-zinc-400">
                    {subscription.plan.name}
                    <div className="font-mono text-[10px] text-zinc-500">
                      {subscription.plan.downloadKbps}/
                      {subscription.plan.uploadKbps} Kbps
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <Badge
                      value={subscription.accessType}
                    >
                      {subscription.accessType === "pppoe"
                        ? "PPPoE"
                        : "Hotspot"}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    <Badge
                      value={
                        subscription.isTrial ? "trial" : subscription.status
                      }
                    />
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {subscription.currentPeriodEnd
                      .toISOString()
                      .slice(0, 10)}
                    {days < 0 ? (
                      <span className="ml-1.5 text-[10px] text-rose-500">
                        overdue
                      </span>
                    ) : days <= 7 ? (
                      <span className="ml-1.5 text-[10px] text-amber-500">
                        {days}d
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-300">
                    {formatMoney(subscription.plan.priceMinor)}
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      <p className="mt-4 text-[12px] text-zinc-500">
        Showing up to 500 subscribers. The full list, with the usage for each
        one, is in the reports.
      </p>
    </>
  );
}
