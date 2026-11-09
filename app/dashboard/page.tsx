import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { getOverview, getSubscriberCounts, getNetworkStatus } from "@/lib/data";
import {
  attentionSummary,
  prioritise,
  attentionCount,
  ATTENTION_LINKS,
  provisioningHealth,
  voucherSales,
  PROVISION_LABELS,
  VOUCHER_LABELS,
} from "@/lib/console/insights";
import { formatMoney, formatMoneyCompact, monthLabel } from "@/lib/analytics";
import {
  Card,
  StatStrip,
  Table,
  PageHeader,
  EmptyState,
} from "@/components/ui";
import { HorizontalBarChart, LineChart, MixStrip } from "@/components/charts";

export const dynamic = "force-dynamic";

/**
 * The state of a subscriber's access on the network.
 *
 * The colours are the console's three: the accent for working, copper for
 * waiting, the danger colour for broken. There is no purple and no blue —
 * a state the reader has to decode is a state the reader has to think about.
 */
const PROVISION_TONE: Record<string, string> = {
  applied: "text-emerald-400",
  pending: "text-amber-400",
  failed: "text-rose-400",
  drifted: "text-zinc-400",
};

/**
 * Every provisioning state, always, in the order an operator reads them.
 *
 * The counts are shown even when they are zero, because "0 failed" is
 * information and a missing row is not. It also means the card does not
 * change shape as the operator's network grows.
 */
const PROVISION_STATES = ["applied", "pending", "failed", "drifted"];

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ denied?: string }>;
}) {
  const { denied } = await searchParams;
  const session = await requireStaff("/dashboard");

  const [overview, counts, network, attention, provisioning, vouchers] =
    await Promise.all([
      getOverview(session),
      getSubscriberCounts(session),
      getNetworkStatus(session),
      attentionSummary(session.tenantId),
      provisioningHealth(session.tenantId),
      voucherSales(session.tenantId),
    ]);

  // Worst first, so the band under the header is the one thing an operator
  // reads before anything else.
  const attentionItems = prioritise(attention);

  // A new operator has nothing set up yet, and the setup guide is the most
  // useful thing the dashboard can offer them. An operator with six
  // subscribers and a wired router does not need it, and the space is
  // better spent on the network.
  const isNewOperator =
    network.routers.length === 0 && overview.activeSubscribers === 0;

  const voucherBucket = (bucket: string) =>
    vouchers.find((v) => v.bucket === bucket);
  const shelfValue =
    voucherBucket("unused")?.amountMinor ?? 0n;
  const soldValue = voucherBucket("active")?.amountMinor ?? 0n;

  const statusBreakdown = [
    {
      label: "Active",
      value: overview.activeSubscribers,
      color: "#2E9E82",
    },
    {
      label: "Trial",
      value: overview.trialSubscribers,
      color: "#8A97A6",
    },
    {
      label: "Suspended",
      value: overview.suspendedSubscribers,
      color: "#E06865",
    },
  ];

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`${session.tenantName} — live operational view`}
        action={
          <Link
            href="/dashboard/reports"
            className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-700"
          >
            Full reports
          </Link>
        }
      />

      {denied && (
        <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
          Your role does not have permission to open that page.
        </div>
      )}

      {attentionItems.length > 0 && (
        <section className="mb-4 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/50 shadow-console">
          <div className="flex items-center justify-between border-b border-zinc-800/70 px-5 py-3">
            <div className="flex items-center gap-2.5">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-400" />
              </span>
              <h2 className="text-sm font-semibold text-zinc-100">
                {attentionCount(attentionItems)} things need you
              </h2>
            </div>
            <Link
              href="/dashboard/attention"
              className="text-xs text-zinc-400 transition hover:text-emerald-400"
            >
              Action centre →
            </Link>
          </div>
          <ul className="divide-y divide-zinc-800/70">
            {attentionItems.slice(0, 4).map((item) => {
              const link = ATTENTION_LINKS[item.kind];
              return (
                <li key={item.kind}>
                  <Link
                    href={link?.href ?? "/dashboard/attention"}
                    className="flex items-center gap-3 px-5 py-2.5 transition hover:bg-zinc-900/80"
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        item.severity === "bad"
                          ? "bg-rose-400"
                          : item.severity === "warn"
                            ? "bg-amber-400"
                            : "bg-zinc-600"
                      }`}
                    />
                    <span className="min-w-0 flex-1 truncate text-sm text-zinc-300">
                      {item.label}
                    </span>
                    <span className="shrink-0 font-mono text-xs text-zinc-500 tabular">
                      {item.itemCount}
                    </span>
                    {item.amountMinor > 0n && (
                      <span className="shrink-0 font-mono text-xs text-zinc-400 tabular">
                        {formatMoney(item.amountMinor)}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* The four figures, on one band.
          They were four separate cards, which made four unrelated widgets
          out of one statement. They are the same statement now, with the
          rules between them drawn as hairlines. */}
      <StatStrip
        className="mb-5"
        stats={[
          {
            label: "Active subscribers",
            value: overview.activeSubscribers,
            hint: `${counts.expiringSoon} expiring within 7 days`,
          },
          {
            label: "MRR",
            value: formatMoneyCompact(overview.mrrMinor),
            hint: `ARPU ${formatMoney(overview.arpuMinor)}`,
            tone: "good",
          },
          {
            label: "Outstanding",
            value: formatMoneyCompact(overview.outstandingMinor),
            hint: `${overview.collectionRatePercent.toFixed(0)}% collected`,
            tone: overview.outstandingMinor > 0n ? "warn" : "good",
          },
          {
            label: "Net growth (30d)",
            value: `${overview.netGrowthLast30 >= 0 ? "+" : ""}${overview.netGrowthLast30}`,
            hint: `${overview.newLast30} new · ${overview.churnedLast30} churned`,
            tone: overview.netGrowthLast30 >= 0 ? "good" : "bad",
          },
        ]}
      />

      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <Card
          title="Subscriber growth"
          description="Added versus churned, last 6 months"
          className="lg:col-span-2"
        >
          <LineChart
            data={overview.growthSeries.map((g) => ({
              label: monthLabel(g.month),
              added: g.added,
              churned: -g.churned,
            }))}
            series={[
              { key: "added", color: "#2E9E82", label: "Added" },
              { key: "churned", color: "#E06865", label: "Churned" },
            ]}
            formatValue={(v) => String(v)}
          />
        </Card>

        <Card title="Subscriber mix">
          {statusBreakdown.every((s) => s.value === 0) ? (
            <EmptyState message="No subscribers yet." />
          ) : (
            <MixStrip data={statusBreakdown} />
          )}
        </Card>
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <Card
          title="Arrears ageing"
          description="Unpaid invoices by how overdue they are"
          action={
            <Link
              href="/dashboard/invoices"
              className="text-xs text-zinc-400 hover:text-emerald-400"
            >
              View invoices
            </Link>
          }
        >
          {overview.arrears.every((b) => b.count === 0) ? (
            <EmptyState message="Nothing outstanding. Every invoice is settled." />
          ) : (
            <Table headers={["Bucket", "Invoices", "Amount"]}>
              {overview.arrears.map((b) => (
                <tr key={b.label}>
                  <td className="px-3 py-2 text-zinc-300">{b.label}</td>
                  <td className="px-3 py-2 font-mono text-zinc-400">{b.count}</td>
                  <td className="px-3 py-2 font-mono text-zinc-200">
                    {formatMoney(b.amountMinor)}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card
          title="Revenue by plan"
          description="MRR contribution per package"
        >
          {overview.revenueByPlan.length === 0 ? (
            <EmptyState message="No revenue-bearing subscriptions." />
          ) : (
            <HorizontalBarChart
              data={overview.revenueByPlan.map((p) => ({
                label: p.plan,
                value: Number(p.mrrMinor / 100n),
              }))}
              formatValue={(v) => `KES ${v.toLocaleString("en-KE")}`}
            />
          )}
        </Card>

        <Card
          title="Hotspot vouchers"
          description="Codes on the shelf and codes sold"
          action={
            <Link
              href="/dashboard/vouchers"
              className="text-xs text-zinc-400 hover:text-emerald-400"
            >
              Open
            </Link>
          }
        >
          {vouchers.length === 0 ? (
            <EmptyState message="No vouchers generated yet." />
          ) : (
            <>
              <dl className="space-y-2 text-sm">
                <Row
                  label={VOUCHER_LABELS.unused}
                  value={voucherBucket("unused")?.itemCount ?? 0}
                />
                <Row
                  label={VOUCHER_LABELS.active}
                  value={voucherBucket("active")?.itemCount ?? 0}
                />
                <Row
                  label={VOUCHER_LABELS.expired}
                  value={voucherBucket("expired")?.itemCount ?? 0}
                />
              </dl>
              <dl className="mt-3 space-y-2 border-t border-zinc-800 pt-3 text-sm">
                <Row label="Value on the shelf" value={formatMoney(shelfValue)} />
                <Row label="Value sold" value={formatMoney(soldValue)} />
              </dl>
            </>
          )}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card
          title="Network & access"
          description="The routers, and whether subscribers can actually connect"
          className="lg:col-span-2"
          action={
            <Link
              href="/dashboard/network"
              className="text-xs text-zinc-400 hover:text-emerald-400"
            >
              Open
            </Link>
          }
        >
          {network.routers.length === 0 ? (
            <EmptyState message="No router registered yet. The platform can bill subscribers before it can put them on the network." />
          ) : (
            <ul className="space-y-2.5">
              {network.routers.map((r) => (
                <li key={r.id} className="text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="truncate text-zinc-200">{r.nasName}</span>
                    <span
                      className={
                        r.wiringStatus === "wired"
                          ? "text-emerald-400"
                          : "text-amber-400"
                      }
                    >
                      {r.wiringStatus === "wired" ? "wired" : "not wired"}
                    </span>
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                    {[r.ipAddress, r.lastVerifiedAt
                      ? `checked ${r.lastVerifiedAt
                          .toISOString()
                          .slice(0, 16)
                          .replace("T", " ")}`
                      : "never checked"].join(" · ")}
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4 border-t border-zinc-800 pt-3">
            <div className="text-[11px] uppercase tracking-wide text-zinc-500">
              Subscriber access
            </div>
            <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5">
              {PROVISION_STATES.map((state) => (
                <li key={state} className="text-sm">
                  <span className={PROVISION_TONE[state] ?? "text-zinc-300"}>
                    {provisioning.find((p) => p.state === state)?.itemCount ?? 0}
                  </span>{" "}
                  <span className="text-zinc-400">{PROVISION_LABELS[state]}</span>
                </li>
              ))}
            </ul>
          </div>
        </Card>

        {isNewOperator ? (
          <Card
            title="Getting started"
            description="Order of operations for a new operator"
            action={
              <Link
                href="/dashboard/setup"
                className="text-xs text-emerald-400 hover:text-emerald-300"
              >
                Open setup guide
              </Link>
            }
          >
            <ol className="space-y-1.5 text-sm text-zinc-400">
              <li>1. Configure M-Pesa in Settings</li>
              <li>2. Register the router as a RADIUS client</li>
              <li>3. Create plans with RADIUS groups</li>
              <li>4. Add subscribers, optionally on a free trial</li>
              <li>5. Test connectivity from Network</li>
            </ol>
          </Card>
        ) : (
          <Card
            title="Trials"
            description="14-day free trials on the platform"
            action={
              <Link
                href="/dashboard/subscriptions"
                className="text-xs text-zinc-400 hover:text-emerald-400"
              >
                Open
              </Link>
            }
          >
            <dl className="space-y-2 text-sm">
              <Row label="In trial" value={overview.trialSubscribers} />
              <Row
                label="Auto-convert enabled"
                value="per subscription"
              />
            </dl>
            <dl className="mt-3 space-y-2 border-t border-zinc-800 pt-3 text-sm">
              <Row label="Usage records" value={network.liveSessions} />
              <Row label="Open tickets" value={network.openTickets} />
            </dl>
          </Card>
        )}
      </div>
    </>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-zinc-500">{label}</dt>
      <dd className="font-mono text-zinc-200">{value}</dd>
    </div>
  );
}
