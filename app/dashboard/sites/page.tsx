import { requireStaff } from "@/lib/auth";
import { estateOverview, siteTrend } from "@/lib/analytics/sites";
import { Card, Stat, Table, PageHeader, EmptyState, Badge } from "@/components/ui";
import { LineChart } from "@/components/charts";
import { formatMoney } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * The sites.
 *
 * Westlands, Kisingi, Utawala — the places the operator has a presence.
 *
 * THE SCREEN IS ORGANISED BY WHAT THE OPERATOR ASKS
 *
 *   "Which routers are off?"        — the attention list at the top,
 *                                     worst first.
 *   "How many clients do I have?"   — the totals, and per site.
 *   "What is each town earning?"    — the revenue, split by access type.
 *   "How is it trending?"           — the chart.
 *
 * A ROUTER THAT CANNOT BE REACHED IS STILL ON THIS SCREEN
 *
 * That is the important thing. The operator registers a router by its
 * address and the platform knows it is at Utawala. Whether the platform
 * can REACH it is a separate observation, and it is reported as a state
 * — offline — rather than by making the router disappear.
 *
 * So "Utawala has one router offline" is a sentence this screen can
 * say, and it is the sentence that tells the operator to drive out to
 * Utawala.
 */
export default async function SitesPage({
  searchParams,
}: {
  searchParams: Promise<{ site?: string; period?: string }>;
}) {
  const session = await requireStaff("/dashboard/sites");
  const params = await searchParams;

  const estate = await estateOverview(session.tenantId);
  const selected = params.site
    ? estate.sites.find((site) => site.id === params.site)
    : null;

  // The operator's choice of window: a day for "today", a week for "how
  // is the site trending", a month for the board. The default is the
  // month, because that is the question most often asked about a site.
  const period = (["day", "week", "month"] as const).includes(
    (params.period ?? "month") as "day" | "week" | "month",
  )
    ? (params.period ?? "month") as "day" | "week" | "month"
    : "month";

  const trend = await siteTrend(
    session.tenantId,
    selected?.id ?? null,
    period,
  );

  return (
    <>
      <PageHeader
        title="Sites"
        description="Every location, its routers, its subscribers and its revenue"
      />

      {/* The things that cost money come first. */}
      {estate.attention.length > 0 ? (
        <div className="mb-4 space-y-2">
          {estate.attention.map((item, index) => (
            <div
              key={`${item.siteId}-${index}`}
              className={`rounded-panel border px-4 py-3 text-sm ${
                item.severity === "bad"
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-200"
              }`}
            >
              <span className="font-medium">{item.siteName}</span> —{" "}
              {item.message}
            </div>
          ))}
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {(["day", "week", "month"] as const).map((option) => {
          const active = option === period;
          const href = selected
            ? `/dashboard/sites?site=${selected.id}&period=${option}`
            : `/dashboard/sites?period=${option}`;

          return (
            <a
              key={option}
              href={href}
              className={`rounded-panel border px-3 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                  : "border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
              }`}
            >
              {option === "day"
                ? "Daily"
                : option === "week"
                  ? "Weekly"
                  : "Monthly"}
            </a>
          );
        })}
        <span className="ml-1 text-[12px] text-zinc-500">
          {selected ? selected.name : "All sites"}
        </span>
      </div>

      <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Routers online"
          value={`${estate.totals.routersOnline} / ${estate.totals.routers}`}
          tone={estate.totals.routersOffline > 0 ? "warn" : "good"}
          hint={
            estate.totals.routersOffline > 0
              ? `${estate.totals.routersOffline} not answering`
              : "All answering"
          }
        />
        <Stat
          label="PPPoE clients"
          value={String(estate.totals.pppoe)}
          hint="Across every site"
        />
        <Stat
          label="Hotspot clients"
          value={String(estate.totals.hotspot)}
          hint="Vouchers and hotspot subscribers"
        />
        <Stat
          label="Monthly revenue"
          value={formatMoney(estate.totals.revenueMinor)}
          hint={`${estate.totals.sites} site${estate.totals.sites === 1 ? "" : "s"}`}
        />
      </div>

      <div className="mb-4">
        <Card
          title={selected ? `${selected.name} — revenue trend` : "Revenue trend"}
          description={
            selected
              ? "What this site collected, by period"
              : "What every site collected together, by period"
          }
        >
          <LineChart
            data={trend.buckets.map((bucket) => ({
              label: bucket.label,
              collected: Number(bucket.collectedMinor) / 100,
              mrr: Number(bucket.mrrMinor) / 100,
            }))}
            series={[
              { key: "mrr", color: "var(--c-chart-1)", label: "Recurring revenue" },
              { key: "collected", color: "var(--c-chart-5)", label: "Collected" },
            ]}
            formatValue={(value) => formatMoney(BigInt(Math.round(value * 100)))}
            height={180}
          />
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        <Card title="Sites" description="Click a site to drill in">
          {estate.sites.length === 0 ? (
            <EmptyState message="No sites yet. Add one to group your routers and subscribers by location." />
          ) : (
            <Table
              headers={[
                "Site",
                "Routers",
                "PPPoE",
                "Hotspot",
                "MRR",
                "Renewing",
              ]}
            >
              {estate.sites.map((site) => (
                <tr
                  key={site.id}
                  className={
                    selected?.id === site.id ? "bg-zinc-800/40" : undefined
                  }
                >
                  <td className="px-3 py-2">
                    <a
                      href={`/dashboard/sites?site=${site.id}`}
                      className="text-zinc-100 underline-offset-2 hover:underline"
                    >
                      {site.name}
                    </a>
                    <div className="text-[12px] text-zinc-500">
                      {site.code}
                      {site.region ? ` · ${site.region}` : ""}
                    </div>
                    <a
                      href={`/dashboard/sites/${site.id}/subscribers`}
                      className="mt-0.5 inline-block text-[11px] text-emerald-400/80 underline-offset-2 hover:underline"
                    >
                      {site.subscribers.total} subscriber
                      {site.subscribers.total === 1 ? "" : "s"}
                    </a>
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={
                        site.routersOffline > 0
                          ? "text-rose-500"
                          : site.routersOnline > 0
                            ? "text-emerald-400"
                            : "text-zinc-500"
                      }
                    >
                      {site.routersOnline}/{site.routers.length}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-300">
                    {site.subscribers.pppoe}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-300">
                    {site.subscribers.hotspot}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-200">
                    {formatMoney(site.revenue.totalMinor)}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {site.renewingSoon}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        {selected ? (
          <SiteDetail site={selected} />
        ) : (
          <Card title="A site">
            <p className="text-sm leading-relaxed text-zinc-400">
              Pick a site to see its routers, their state, and the traffic
              through them.
            </p>
            <p className="mt-3 text-sm leading-relaxed text-zinc-400">
              A router that the platform cannot reach is still shown here,
              marked offline. It is registered and it is at this site —
              the platform just cannot talk to it right now, which is a
              different problem from not having set it up at all.
            </p>
          </Card>
        )}
      </div>

      <div className="mt-4">
        <Card
          title="Every router"
          description="Registered routers, whether or not they are answering"
        >
          {estate.sites.flatMap((site) =>
            site.routers.map((router) => (
              <div
                key={router.id}
                className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/70 py-2.5 last:border-0"
              >
                <div>
                  <div className="text-sm text-zinc-200">{router.name}</div>
                  <div className="text-[12px] text-zinc-500">
                    {site.name} ·{" "}
                    <span className="font-mono">
                      {router.ipAddress ?? router.nasName}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  {router.rxBps !== null ? (
                    <div className="text-right">
                      <div className="font-mono text-xs text-zinc-300">
                        ↓ {formatRate(router.rxBps)} ↑{" "}
                        {formatRate(router.txBps ?? 0)}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        measured traffic
                      </div>
                    </div>
                  ) : null}

                  <Badge value={router.healthStatus} />

                  {router.silentForSeconds !== null ? (
                    <span className="text-[11px] text-rose-500">
                      silent for {formatDuration(router.silentForSeconds)}
                    </span>
                  ) : null}
                </div>
              </div>
            )),
          )}
          {estate.totals.routers === 0 ? (
            <EmptyState message="No routers are registered yet." />
          ) : null}
        </Card>
      </div>
    </>
  );
}

/**
 * One site's detail.
 */
function SiteDetail({
  site,
}: {
  site: Awaited<ReturnType<typeof estateOverview>>["sites"][number];
}) {
  return (
    <Card
      title={site.name}
      description={`${site.code}${site.region ? ` · ${site.region}` : ""}`}
    >
      <div className="mb-4 grid grid-cols-2 gap-3">
        <div className="rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wide text-zinc-500">
            PPpoE revenue
          </div>
          <div className="mt-0.5 font-mono text-sm text-zinc-200">
            {formatMoney(site.revenue.pppoeMinor)}
          </div>
        </div>
        <div className="rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wide text-zinc-500">
            Hotspot revenue
          </div>
          <div className="mt-0.5 font-mono text-sm text-zinc-200">
            {formatMoney(site.revenue.hotspotMinor)}
          </div>
        </div>
      </div>

      <dl className="space-y-2 text-sm">
        <div className="flex justify-between">
          <dt className="text-zinc-500">Routers</dt>
          <dd className="font-mono text-zinc-200">
            {site.routersOnline} online · {site.routersOffline} offline ·{" "}
            {site.routersUnknown} unknown
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-zinc-500">Subscribers</dt>
          <dd className="font-mono text-zinc-200">
            {site.subscribers.total} ({site.subscribers.active} active)
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-zinc-500">Trials</dt>
          <dd className="font-mono text-zinc-200">{site.subscribers.trial}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-zinc-500">Renewing in 30 days</dt>
          <dd className="font-mono text-zinc-200">{site.renewingSoon}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-zinc-500">Usage this period</dt>
          <dd className="font-mono text-zinc-200">
            {formatBytes(site.usageBytes)}
          </dd>
        </div>
      </dl>
    </Card>
  );
}

/**
 * A rate in bits per second, in the units a person reads.
 */
function formatRate(bps: number): string {
  if (bps <= 0) return "0 bps";
  if (bps < 1000) return `${Math.round(bps)} bps`;
  if (bps < 1_000_000) return `${(bps / 1000).toFixed(1)} Kbps`;
  if (bps < 1_000_000_000) return `${(bps / 1_000_000).toFixed(1)} Mbps`;
  return `${(bps / 1_000_000_000).toFixed(2)} Gbps`;
}

/**
 * Bytes, in the units a person reads.
 */
function formatBytes(bytes: bigint): string {
  const value = Number(bytes);
  if (value <= 0) return "0 B";
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  if (value < 1024 ** 4) return `${(value / 1024 ** 3).toFixed(1)} GB`;
  return `${(value / 1024 ** 4).toFixed(2)} TB`;
}

/**
 * A duration, in words.
 */
function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
