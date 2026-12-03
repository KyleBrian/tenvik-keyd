import { requireStaff } from "@/lib/auth";
import {
  ACTIVITY_WINDOWS,
  organisationAnalytics,
} from "@/lib/analytics/platform";
import {
  networkAnalytics,
  formatBytes,
  ACCESS_LABELS,
  ACCESS_ORDER,
  CHART_COLOURS,
} from "@/lib/analytics/network";
import { formatMoney } from "@/lib/analytics";
import {
  Card,
  StatStrip,
  Table,
  PageHeader,
  EmptyState,
  Badge,
} from "@/components/ui";
import { HorizontalBarChart, LineChart } from "@/components/charts";
import Link from "next/link";

export const dynamic = "force-dynamic";

/**
 * Organisation analytics.
 *
 * Every other screen in the console is about the operator's money. This
 * one is about this organisation's operation: is it doing its job,
 * and is it failing quietly.
 *
 * The window is a query parameter, because the right window depends on
 * the question. A week for "is it working today". A quarter for "is it
 * working".
 */

/**
 * A rate, the way an operator reads it.
 *
 * Null means there was nothing to measure — which is different from a
 * rate of zero, and saying "0%" when nothing was attempted is the kind
 * of small lie that makes a dashboard untrustworthy.
 */
function rateText(value: number | null): string {
  if (value === null) return "No attempts";
  return `${value}%`;
}

function rateTone(value: number | null): "good" | "warn" | "bad" | undefined {
  if (value === null) return undefined;
  if (value >= 95) return "good";
  if (value >= 80) return "warn";
  return "bad";
}

export default async function OrganisationAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ window?: string }>;
}) {
  const session = await requireStaff("/dashboard/analytics");
  const params = await searchParams;

  const a = await organisationAnalytics(session.tenantId, params.window);
  const net = await networkAnalytics(session.tenantId, a.window.days);

  // The access types that actually carry traffic in this window. A series
  // with no traffic at all is not drawn — an empty line on a chart is a
  // line the reader has to work out the meaning of.
  const activeAccess = ACCESS_ORDER.filter((key) =>
    net.days.some((day) => (day.bytesIn[key] ?? 0) + (day.bytesOut[key] ?? 0) > 0),
  );

  const totalBytes = net.byAccess.reduce((s, a) => s + a.value, 0);

  // The share of a site's subscribers is a share of the subscribers that
  // were added to a SITE. A subscriber with no site is not in the
  // denominator, so the column adds up to a hundred.
  const withSite = a.adoption.bySite.reduce(
    (sum, site) => sum + site.subscribers,
    0,
  );

  return (
    <>
      <PageHeader
        title="Organisation analytics"
        description="Operational performance and activity for this organisation"
      />

      {/* The window. */}
      <div className="mb-6 flex flex-wrap items-center gap-2">
        {ACTIVITY_WINDOWS.map((w) => {
          const active = w.days === a.window.days;
          return (
            <Link
              key={w.key}
              href={`/dashboard/analytics?window=${w.key}`}
              className={
                active
                  ? "rounded-panel bg-emerald-500/15 px-3 py-1.5 text-[13px] font-medium text-emerald-400"
                  : "rounded-panel border border-zinc-800 px-3 py-1.5 text-[13px] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
              }
            >
              Last {w.label}
            </Link>
          );
        })}
      </div>

      <StatStrip
        className="mb-4"
        stats={[
                { label: "Subscribers added", value: a.adoption.subscribersAdded, hint: `Last ${a.window.label}` },
                { label: "Hotspot customers", value: a.adoption.hotspotCustomers, hint: "Through the portal" },
                { label: "Collected", value: formatMoney(a.adoption.collectedMinor), hint: `Last ${a.window.label}`, tone: "good" },
                { label: "Sites with service", value: a.adoption.activeSites, hint: "Towns or estates" },
        ]}
      />

      {/* Did it work? The panel an operator opens when something feels
          wrong and they want to know whether it is them or the system. */}
      <Card
        title="Did it work?"
        description="Outcomes, not intentions. A service that fails quietly is worse than one that is down."
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              label: "Sign-ins",
              value: a.reliability.signIns,
              hint: "people who got in",
            },
            {
              label: "Provisioning",
              value: a.reliability.provisioning,
              hint: "subscribers put on the router",
            },
            {
              label: "Payments",
              value: a.reliability.payments,
              hint: "M-Pesa that landed",
            },
            {
              label: "Vouchers",
              value: a.reliability.vouchers,
              hint: "codes sold and redeemed",
            },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-panel border border-zinc-800 bg-zinc-900 p-4"
            >
              <p className="text-[11px] uppercase tracking-[0.14em] text-zinc-500">
                {item.label}
              </p>
              <p
                className={
                  item.value.rate === null
                    ? "mt-2 font-mono text-[19px] leading-none text-zinc-500"
                    : rateTone(item.value.rate) === "bad"
                      ? "mt-2 font-mono text-[26px] leading-none text-rose-500 tabular"
                      : rateTone(item.value.rate) === "warn"
                        ? "mt-2 font-mono text-[26px] leading-none text-amber-500 tabular"
                        : "mt-2 font-mono text-[26px] leading-none text-emerald-400 tabular"
                }
              >
                {rateText(item.value.rate)}
              </p>
              <p className="mt-2 text-[12.5px] text-zinc-500">
                {item.value.ok} of {item.value.total} {item.hint}
              </p>
            </div>
          ))}
        </div>
      </Card>

      {/* THE NETWORK.
          *
          * This is the section the page was missing. Everything above it
          * describes the organisation; this describes the product. An ISP is a
          * pipe, and the operator's first question about a pipe is how much is
          * going through it and who is pushing it.
          *
          * The lines are smooth, because traffic breathes and a staircase
          * makes the reader see a step that is not in the data — and because a
          * spline that overshoots can draw negative traffic, which would be a
          * chart lying. The monotone curve cannot.
          */}
      <Card
        className="mt-4"
        title="Traffic on the network"
        description={`Bytes carried, day by day — last ${a.window.label}`}
      >
        {totalBytes === 0 ? (
          <EmptyState message="No traffic has crossed the network in this window." />
        ) : (
          <>
            <LineChart
              data={net.days.map((day) => ({
                label: day.label,
                ...Object.fromEntries(
                  activeAccess.map((key) => [
                    key,
                    (day.bytesIn[key] ?? 0) + (day.bytesOut[key] ?? 0),
                  ]),
                ),
              }))}
              series={activeAccess.map((key) => ({
                key,
                color:
                  key === "pppoe"
                    ? CHART_COLOURS.viridian
                    : key === "hotspot"
                      ? CHART_COLOURS.copper
                      : CHART_COLOURS.neutral,
                label: ACCESS_LABELS[key] ?? key,
              }))}
              formatValue={(v) => formatBytes(v)}
              axisWidth={54}
              height={190}
            />

            <div className="mt-5 grid gap-4 border-t border-zinc-800 pt-4 sm:grid-cols-4">
              {[
                {
                  label: "Total carried",
                  value: formatBytes(totalBytes),
                  hint: `across ${net.window.label}`,
                },
                {
                  label: "Busiest access",
                  value: net.busiest?.label ?? "—",
                  hint: net.busiest ? formatBytes(net.busiest.bytes) : "no traffic",
                },
                {
                  label: "Sessions",
                  value: String(net.totalSessions),
                  hint: "connections opened",
                },
                {
                  label: "Connected time",
                  value:
                    net.totalSeconds > 3600
                      ? `${Math.round(net.totalSeconds / 3600)} h`
                      : `${Math.round(net.totalSeconds / 60)} min`,
                  hint: "across every session",
                },
              ].map((item) => (
                <div key={item.label}>
                  <p className="text-[11px] uppercase tracking-[0.14em] text-zinc-500">
                    {item.label}
                  </p>
                  <p className="mt-1.5 font-mono text-[18px] leading-none text-zinc-200 tabular">
                    {item.value}
                  </p>
                  <p className="mt-1.5 text-[12px] text-zinc-500">{item.hint}</p>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      <div className="my-4 grid gap-4 lg:grid-cols-2">
        <Card
          title="Sessions on the network"
          description={`Connections opened, day by day — last ${a.window.label}`}
        >
          {net.totalSessions === 0 ? (
            <EmptyState message="No sessions were opened in this window." />
          ) : (
            <LineChart
              data={net.days.map((day) => ({
                label: day.label,
                ...Object.fromEntries(
                  activeAccess.map((key) => [key, day.sessions[key] ?? 0]),
                ),
              }))}
              series={activeAccess.map((key) => ({
                key,
                color:
                  key === "pppoe"
                    ? CHART_COLOURS.viridian
                    : key === "hotspot"
                      ? CHART_COLOURS.copper
                      : CHART_COLOURS.neutral,
                label: ACCESS_LABELS[key] ?? key,
              }))}
              formatValue={(v) => String(Math.round(v))}
              axisWidth={40}
              height={170}
            />
          )}
        </Card>

        <Card
          title="What was done"
          description="Most frequent actions"
        >
          {a.actions.length === 0 ? (
            <EmptyState message="No actions recorded in this window yet." />
          ) : (
            <HorizontalBarChart
              data={a.actions.map((action) => ({
                label: action.label,
                value: action.count,
              }))}
              formatValue={(v) => String(v)}
            />
          )}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Activity"
          description={`Everything that happened, day by day — last ${a.window.label}`}
        >
          {a.series.every((d) => d.events === 0) ? (
            <EmptyState message="Nothing recorded in this window yet." />
          ) : (
            <LineChart
              data={a.series.map((d) => ({
                label: d.label,
                total: d.events,
                people: d.byPeople,
                system: d.bySystem,
              }))}
              series={[
                { key: "people", color: "var(--c-chart-1)", label: "By people" },
                { key: "system", color: "var(--c-chart-2)", label: "By the system" },
              ]}
              formatValue={(v) => String(Math.round(v))}
              axisWidth={40}
            />
          )}
        </Card>

        <Card
          title="The new town"
          description="Subscribers added per site in this window — for a pilot in a place you have just started"
        >
          {a.adoption.bySite.length === 0 ? (
            <EmptyState message="No subscribers were added to a site in this window." />
          ) : (
            <Table headers={["Site", "Subscribers added", "Share"]}>
              {a.adoption.bySite.map((site) => (
                <tr key={site.id}>
                  <td className="px-3 py-2 text-zinc-300">{site.name}</td>
                  <td className="px-3 py-2 font-mono text-zinc-400 tabular">
                    {site.subscribers}
                  </td>
                  <td className="px-3 py-2">
                    <Badge value="active">
                      {withSite === 0
                        ? "0%"
                        : `${Math.round((site.subscribers / withSite) * 100)}%`}
                    </Badge>
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Where the traffic came from"
          description="Bytes by the kind of access that carried them"
        >
          {net.byAccess.length === 0 ? (
            <EmptyState message="No traffic to divide up." />
          ) : (
            <div className="space-y-4">
              {net.byAccess.map((entry) => (
                <div key={entry.label}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-[13px] text-zinc-300">
                      {entry.label}
                    </span>
                    <span className="font-mono text-[13px] text-zinc-400 tabular">
                      {formatBytes(entry.value)}
                      <span className="ml-2 text-zinc-500">
                        {Math.round((entry.value / (totalBytes || 1)) * 100)}%
                      </span>
                    </span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-zinc-800/70">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.max((entry.value / (totalBytes || 1)) * 100, 1.5)}%`,
                        backgroundColor: entry.color,
                      }}
                    />
                  </div>
                </div>
              ))}
              <p className="border-t border-zinc-800 pt-3 text-[12.5px] leading-relaxed text-zinc-500">
                PPPoE is a contracted subscriber on a wired link. Hotspot is
                somebody on the wifi with a code. An operator who cannot tell
                them apart cannot price them apart either.
              </p>
            </div>
          )}
        </Card>

        <Card
          title="The counter"
          description="Hotspot codes — made, sold and redeemed"
        >
          <div className="grid grid-cols-3 gap-4">
            <div>
              <p className="font-mono text-[24px] leading-none text-zinc-200 tabular">
                {a.adoption.vouchersMade}
              </p>
              <p className="mt-1.5 text-[12.5px] text-zinc-500">Made</p>
            </div>
            <div>
              <p className="font-mono text-[24px] leading-none text-emerald-400 tabular">
                {a.adoption.vouchersRedeemed}
              </p>
              <p className="mt-1.5 text-[12.5px] text-zinc-500">Sold</p>
            </div>
            <div>
              <p className="font-mono text-[24px] leading-none text-zinc-200 tabular">
                {a.adoption.hotspotCustomers}
              </p>
              <p className="mt-1.5 text-[12.5px] text-zinc-500">
                Customers online
              </p>
            </div>
          </div>
          <p className="mt-5 border-t border-zinc-800 pt-4 text-[13px] leading-relaxed text-zinc-500">
            A code that is made and never sold is either stock on the shelf
            or a price nobody wants. Both are worth knowing before the
            next batch.
          </p>
        </Card>
      </div>

      <Card
        title="What happened, most recently"
        description="This organisation's own activity record, newest first"
      >
        {a.feed.length === 0 ? (
          <EmptyState message="Nothing recorded yet." />
        ) : (
          <Table headers={["When", "What", "Who", "On"]}>
            {a.feed.map((entry) => (
              <tr key={entry.id}>
                <td className="whitespace-nowrap px-3 py-2 font-mono text-[12.5px] text-zinc-500">
                  {entry.createdAt.toISOString().slice(5, 16).replace("T", " ")}
                </td>
                <td className="px-3 py-2 text-zinc-300">{entry.label}</td>
                <td className="px-3 py-2 text-zinc-400">{entry.actor}</td>
                <td className="px-3 py-2 text-zinc-500">{entry.entity}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
