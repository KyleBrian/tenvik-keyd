import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { Card, PageHeader, Table, EmptyState, Badge } from "@/components/ui";

export const dynamic = "force-dynamic";

/**
 * Manage the sites.
 *
 * Two things happen here, and both are the operator's hands-on work:
 *
 *   1. A site is created or renamed.
 *   2. A router is attached to a site, or taken off one.
 *
 * WHY ATTACHING A ROUTER IS A SEPARATE ACTION FROM REGISTERING ONE
 *
 * Because they answer different questions. Registering a router says
 * "this device exists and here is how to reach it". Attaching it to a
 * site says "this device serves Westlands". An operator registers
 * routers long before they have agreed which town each one is in, and
 * the platform has to cope with that — a router with no site is still
 * monitored, it just reports against the whole tenant.
 *
 * WHY THE ATTACHMENT IS A SELECT AND NOT A TEXT BOX
 *
 * Because a site is a row in a table, and a typo in a text box creates
 * a site that does not exist and a router that belongs to nothing. The
 * select can only offer sites that exist.
 */
export default async function ManageSitesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const session = await requireStaff("/dashboard/sites/manage");
  const params = await searchParams;

  const [sites, routers] = await withTenant(session.tenantId, async (tx) => {
    const siteRows = await tx.site.findMany({
      where: { tenantId: session.tenantId },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        code: true,
        address: true,
        region: true,
        timezone: true,
        isActive: true,
        _count: { select: { routers: true } },
      },
    });

    const deviceRows = await tx.nasDevice.findMany({
      where: { tenantId: session.tenantId },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        nasName: true,
        ipAddress: true,
        healthStatus: true,
        siteId: true,
      },
    });

    return [siteRows, deviceRows];
  });

  return (
    <>
      <PageHeader
        title="Manage sites"
        description="Create a location, and say which routers serve it"
      />

      {params.error ? (
        <p className="mb-4 rounded-panel border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {params.error === "duplicate"
            ? "A site with that code already exists."
            : "That could not be saved. Check the values and try again."}
        </p>
      ) : null}

      {params.saved ? (
        <p className="mb-4 rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          Saved.
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1fr_1.25fr]">
        <Card title="Add a site" description="The code appears on your routers">
          <form method="post" action="/api/sites" className="space-y-3">
            <input type="hidden" name="tenantId" value={session.tenantId} />

            <label className="block">
              <span className="text-xs text-zinc-500">Name</span>
              <input
                name="name"
                required
                placeholder="Westlands"
                className="mt-1 w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-200 focus-ring-console focus:border-emerald-500/50"
              />
            </label>

            <label className="block">
              <span className="text-xs text-zinc-500">Code</span>
              <input
                name="code"
                required
                placeholder="WDL"
                className="mt-1 w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm uppercase text-zinc-200 focus-ring-console focus:border-emerald-500/50"
              />
            </label>

            <label className="block">
              <span className="text-xs text-zinc-500">Region</span>
              <input
                name="region"
                placeholder="Nairobi"
                className="mt-1 w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-200 focus-ring-console focus:border-emerald-500/50"
              />
            </label>

            <label className="block">
              <span className="text-xs text-zinc-500">Timezone</span>
              <select
                name="timezone"
                defaultValue="Africa/Nairobi"
                className="mt-1 w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-200 focus-ring-console focus:border-emerald-500/50"
              >
                <option value="Africa/Nairobi">Africa/Nairobi</option>
                <option value="Africa/Kampala">Africa/Kampala</option>
                <option value="Africa/Dar_es_Salaam">Africa/Dar es Salaam</option>
                <option value="Africa/Kinshasa">Africa/Kinshasa</option>
                <option value="UTC">UTC</option>
              </select>
            </label>

            <button
              type="submit"
              className="rounded-panel bg-emerald-500 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-500"
            >
              Add site
            </button>
          </form>
        </Card>

        <Card title="Sites" description={`${sites.length} in this organisation`}>
          {sites.length === 0 ? (
            <EmptyState message="No sites yet. Add one on the left." />
          ) : (
            <Table headers={["Site", "Code", "Region", "Routers", "State"]}>
              {sites.map((site) => (
                <tr key={site.id}>
                  <td className="px-3 py-2 text-zinc-200">{site.name}</td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {site.code}
                  </td>
                  <td className="px-3 py-2 text-zinc-400">
                    {site.region ?? "—"}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-300">
                    {site._count.routers}
                  </td>
                  <td className="px-3 py-2">
                    <Badge value={site.isActive ? "active" : "suspended"} />
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>

      <div className="mt-4">
        <Card
          title="Which router serves which site"
          description="A router with no site is still monitored, and reports against the whole organisation"
        >
          {routers.length === 0 ? (
            <EmptyState message="No routers are registered yet." />
          ) : (
            <div className="space-y-2">
              {routers.map((router) => (
                <div
                  key={router.id}
                  className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/70 py-2.5 last:border-0"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-zinc-200">
                        {router.name}
                      </span>
                      <Badge value={router.healthStatus} />
                    </div>
                    <div className="text-[12px] text-zinc-500">
                      <span className="font-mono">
                        {router.ipAddress ?? router.nasName}
                      </span>
                    </div>
                  </div>

                  <form
                    method="post"
                    action="/api/sites/bind"
                    className="flex items-center gap-2"
                  >
                    <input
                      type="hidden"
                      name="nasDeviceId"
                      value={router.id}
                    />
                    <select
                      name="siteId"
                      defaultValue={router.siteId ?? ""}
                      className="rounded-panel border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-300 focus-ring-console focus:border-emerald-500/50"
                    >
                      <option value="">No site</option>
                      {sites.map((site) => (
                        <option key={site.id} value={site.id}>
                          {site.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      className="rounded-panel border border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-300 transition-colors hover:border-emerald-500/50 hover:text-emerald-400"
                    >
                      Save
                    </button>
                  </form>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
