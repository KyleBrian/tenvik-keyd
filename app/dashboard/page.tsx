import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { getOverview, getSubscriberCounts, getNetworkStatus } from "@/lib/data";
import { attentionSummary, prioritise, attentionCount, ATTENTION_LINKS } from "@/lib/console/insights";
import { formatMoney, formatMoneyCompact } from "@/lib/analytics";
import { Card, Stat, Badge, Table, PageHeader, EmptyState, Kpi } from "@/components/ui";
import { BarChart, DonutChart, LineChart } from "@/components/charts";

export const dynamic = "force-dynamic";

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const { denied } = await searchParams;
  const session = await requireStaff("/dashboard");
  const [overview, counts, network, attention] = await Promise.all([
    getOverview(session),
    getSubscriberCounts(session),
    getNetworkStatus(session),
    attentionSummary(session.tenantId),
  ]);
  const attentionItems = prioritise(attention);
  const networkHealthy = network.routers.filter((router) => router.wiringStatus === "wired").length;

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        title="Good morning, here is your operation."
        description={`${session.tenantName} · live view across customers, revenue, and network health`}
        action={<Link href="/dashboard/reports" className="rounded-xl border border-white/10 bg-white/[0.06] px-4 py-2.5 text-sm font-medium text-zinc-200 transition hover:border-emerald-300/30 hover:bg-emerald-300/10 hover:text-emerald-200">Open reports</Link>}
      />

      {denied && <div role="alert" className="rounded-xl border border-amber-300/20 bg-amber-300/[0.07] px-4 py-3 text-sm text-amber-100">Your role does not have permission to open that page.</div>}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Active subscribers" value={overview.activeSubscribers} hint={`${counts.expiringSoon} expire within 7 days`} tone="good" />
        <Kpi label="Monthly recurring revenue" value={formatMoneyCompact(overview.mrrMinor)} hint={`ARPU ${formatMoney(overview.arpuMinor)}`} tone="good" />
        <Kpi label="Outstanding balance" value={formatMoneyCompact(overview.outstandingMinor)} hint={`${overview.collectionRatePercent.toFixed(0)}% collection rate`} tone={overview.outstandingMinor > 0n ? "warn" : "good"} />
        <Kpi label="Net growth · 30 days" value={`${overview.netGrowthLast30 >= 0 ? "+" : ""}${overview.netGrowthLast30}`} hint={`${overview.newLast30} new · ${overview.churnedLast30} churned`} tone={overview.netGrowthLast30 >= 0 ? "good" : "bad"} />
      </section>

      <section className="overflow-hidden rounded-2xl border border-amber-300/20 bg-[#1c1d1a] shadow-console">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-4 sm:px-6">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-amber-200/70">Operator focus</p>
            <h2 className="mt-1 text-base font-semibold text-zinc-50">{attentionItems.length ? `${attentionCount(attentionItems)} things need attention` : "Everything is under control"}</h2>
          </div>
          <Link href="/dashboard/attention" className="text-xs font-medium text-amber-200 transition hover:text-white">Open action centre →</Link>
        </div>
        {attentionItems.length ? <ul className="grid divide-y divide-white/10 md:grid-cols-2 md:divide-x md:divide-y-0">{attentionItems.slice(0, 4).map((item) => { const link = ATTENTION_LINKS[item.kind]; return <li key={item.kind}><Link href={link?.href ?? "/dashboard/attention"} className="flex min-h-16 items-center gap-3 px-5 py-3 transition hover:bg-white/[0.04] sm:px-6"><span className={`size-2 shrink-0 rounded-full ${item.severity === "bad" ? "bg-rose-400" : item.severity === "warn" ? "bg-amber-300" : "bg-zinc-500"}`} aria-hidden /><span className="min-w-0 flex-1 text-sm text-zinc-300">{item.label}</span><Badge value="info">{String(item.itemCount)}</Badge>{item.amountMinor > 0n && <span className="font-mono text-xs tabular text-zinc-400">{formatMoney(item.amountMinor)}</span>}</Link></li>; })}</ul> : <div className="px-5 py-6 text-sm text-zinc-400 sm:px-6">No urgent billing, subscriber, support, or network issues are waiting for you.</div>}
      </section>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(300px,0.9fr)]">
        <Card title="Subscriber movement" description="Added versus churned over the last six months" className="min-w-0">
          <LineChart data={overview.growthSeries.map((g) => ({ label: g.month.slice(5), added: g.added, churned: -g.churned }))} series={[{ key: "added", color: "#45AC87", label: "Added" }, { key: "churned", color: "#fb7185", label: "Churned" }]} />
        </Card>
        <Card title="Subscriber mix" description="Current account status">
          {overview.activeSubscribers + overview.trialSubscribers + overview.suspendedSubscribers === 0 ? <EmptyState message="No subscribers yet." /> : <DonutChart data={[{ label: "Active", value: overview.activeSubscribers, color: "#45AC87" }, { label: "Trial", value: overview.trialSubscribers, color: "#38bdf8" }, { label: "Suspended", value: overview.suspendedSubscribers, color: "#fb7185" }]} />}
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Network health" description="Router wiring and live sessions" tone={networkHealthy < network.devices ? "attention" : "accent"} action={<Link href="/dashboard/network" className="text-xs text-emerald-300 hover:text-white">Open network →</Link>}>
          <div className="grid grid-cols-3 gap-3"><Stat label="Routers" value={network.devices} hint={`${networkHealthy} verified`} tone={networkHealthy < network.devices ? "warn" : "good"} /><Stat label="Sessions" value={network.liveSessions} hint="live records" /><Stat label="Tickets" value={network.openTickets} hint="open support" tone={network.openTickets ? "warn" : "good"} /></div>
          {network.routers.length ? <ul className="mt-5 flex flex-col gap-2 border-t border-white/10 pt-4">{network.routers.slice(0, 4).map((router) => <li key={router.id} className="flex items-center justify-between gap-3 text-xs"><span className="truncate text-zinc-300">{router.nasName}</span><Badge value={router.wiringStatus === "wired" ? "working" : "pending"}>{router.wiringStatus === "wired" ? "verified" : "needs setup"}</Badge></li>)}</ul> : <EmptyState message="No routers connected yet." />}
        </Card>
        <Card title="Arrears ageing" description="Where collection needs focus" action={<Link href="/dashboard/invoices" className="text-xs text-zinc-400 hover:text-emerald-300">View invoices →</Link>}>
          {overview.arrears.every((bucket) => bucket.count === 0) ? <EmptyState message="Nothing outstanding. Every invoice is settled." /> : <Table headers={["Bucket", "Invoices", "Amount"]}>{overview.arrears.map((bucket) => <tr key={bucket.label}><td className="px-3 py-2 text-zinc-300">{bucket.label}</td><td className="px-3 py-2 font-mono tabular text-zinc-400">{bucket.count}</td><td className="px-3 py-2 text-right font-mono tabular text-zinc-200">{formatMoney(bucket.amountMinor)}</td></tr>)}</Table>}
        </Card>
        <Card title="Revenue by plan" description="Monthly recurring revenue contribution"><BarChart data={overview.revenueByPlan.map((plan) => ({ label: plan.plan, value: Number(plan.mrrMinor / 100n) }))} formatValue={(value) => `KSh ${value.toLocaleString("en-KE")}`} /></Card>
      </div>

      <Card title="Next best steps" description="The shortest path from setup to a reliable operation" action={<Link href="/dashboard/setup" className="text-xs text-emerald-300 hover:text-white">Open setup guide →</Link>}>
        <div className="grid gap-3 md:grid-cols-3"><NextStep number="01" title="Connect and verify a router" description="Apply the RADIUS wiring, then prove authentication and CoA." href="/dashboard/network" /><NextStep number="02" title="Create a sellable plan" description="Keep speed, price, and RADIUS group details together." href="/dashboard/plans" /><NextStep number="03" title="Bring in your first subscriber" description="Create the customer, activate access, and watch the first session." href="/dashboard/subscribers/new" /></div>
      </Card>
    </div>
  );
}

function NextStep({ number, title, description, href }: { number: string; title: string; description: string; href: string }) {
  return <Link href={href} className="group rounded-xl border border-white/10 bg-white/[0.025] p-4 transition hover:border-emerald-300/30 hover:bg-emerald-300/[0.05]"><span className="font-mono text-xs text-emerald-300">{number}</span><h3 className="mt-3 text-sm font-semibold text-zinc-100 group-hover:text-emerald-100">{title}</h3><p className="mt-1.5 text-xs leading-5 text-zinc-500">{description}</p></Link>;
}
