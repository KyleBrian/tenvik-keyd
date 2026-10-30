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
  const items = prioritise(attention);
  const wired = network.routers.filter((router) => router.wiringStatus === "wired").length;

  return <div className="flex flex-col gap-6">
    <PageHeader title="Overview" description={`${session.tenantName} / live operations`} action={<Link href="/dashboard/attention" className="text-sm font-medium text-emerald-300 hover:text-white">Action centre <span aria-hidden>→</span></Link>} />
    {denied && <div role="alert" className="border-l-2 border-amber-300 px-3 py-2 text-sm text-amber-100">Your role does not have permission to open that page.</div>}

    <section className="grid gap-px overflow-hidden border border-white/10 bg-white/10 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi label="Subscribers" value={overview.activeSubscribers} hint={`${counts.expiringSoon} expiring soon`} tone="good" />
      <Kpi label="MRR" value={formatMoneyCompact(overview.mrrMinor)} hint={`ARPU ${formatMoney(overview.arpuMinor)}`} tone="good" />
      <Kpi label="Outstanding" value={formatMoneyCompact(overview.outstandingMinor)} hint={`${overview.collectionRatePercent.toFixed(0)}% collected`} tone={overview.outstandingMinor ? "warn" : "good"} />
      <Kpi label="30-day growth" value={`${overview.netGrowthLast30 >= 0 ? "+" : ""}${overview.netGrowthLast30}`} hint={`${overview.newLast30} new / ${overview.churnedLast30} churned`} tone={overview.netGrowthLast30 >= 0 ? "good" : "bad"} />
    </section>

    <section className="border border-white/10 bg-[#151b1c]">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3"><div><p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-amber-300/70">Needs attention</p><h2 className="mt-1 text-sm font-semibold text-white">{items.length ? `${attentionCount(items)} open items` : "No open items"}</h2></div><Link href="/dashboard/attention" className="text-xs text-zinc-400 hover:text-white">View all →</Link></div>
      {items.length ? <div className="divide-y divide-white/10">{items.slice(0, 5).map((item) => { const link = ATTENTION_LINKS[item.kind]; return <Link key={item.kind} href={link?.href ?? "/dashboard/attention"} className="flex items-center gap-3 px-4 py-3 transition hover:bg-white/[0.03]"><span className={`size-1.5 shrink-0 rounded-full ${item.severity === "bad" ? "bg-rose-400" : item.severity === "warn" ? "bg-amber-300" : "bg-zinc-500"}`} /><span className="min-w-0 flex-1 truncate text-sm text-zinc-300">{item.label}</span><span className="text-xs text-zinc-500">{item.itemCount}</span>{item.amountMinor > 0n && <span className="font-mono text-xs tabular text-zinc-400">{formatMoney(item.amountMinor)}</span>}<span className="text-zinc-600" aria-hidden>→</span></Link>; })}</div> : <p className="px-4 py-4 text-sm text-zinc-500">Billing, subscriber, support, and network checks are clear.</p>}
    </section>

    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(260px,0.75fr)]"><Card title="Subscriber movement" description="Last six months" className="min-w-0"><LineChart data={overview.growthSeries.map((g) => ({ label: g.month.slice(5), added: g.added, churned: -g.churned }))} series={[{ key: "added", color: "#45AC87", label: "Added" }, { key: "churned", color: "#fb7185", label: "Churned" }]} /></Card><Card title="Subscriber mix" description="Current status">{overview.activeSubscribers + overview.trialSubscribers + overview.suspendedSubscribers === 0 ? <EmptyState message="No subscribers yet." /> : <DonutChart data={[{ label: "Active", value: overview.activeSubscribers, color: "#45AC87" }, { label: "Trial", value: overview.trialSubscribers, color: "#38bdf8" }, { label: "Suspended", value: overview.suspendedSubscribers, color: "#fb7185" }]} />}</Card></div>

    <div className="grid gap-6 xl:grid-cols-3"><Card title="Network" description="Router and session health" action={<Link href="/dashboard/network" className="text-xs text-emerald-300 hover:text-white">Open →</Link>}><div className="grid grid-cols-3 gap-3"><Stat label="Routers" value={network.devices} hint={`${wired} verified`} tone={wired < network.devices ? "warn" : "good"} /><Stat label="Sessions" value={network.liveSessions} hint="live" /><Stat label="Tickets" value={network.openTickets} hint="open" tone={network.openTickets ? "warn" : "good"} /></div>{network.routers.length ? <ul className="mt-4 border-t border-white/10 pt-3">{network.routers.slice(0, 3).map((router) => <li key={router.id} className="flex items-center justify-between gap-3 py-1.5 text-xs"><span className="truncate text-zinc-400">{router.nasName}</span><Badge value={router.wiringStatus === "wired" ? "working" : "pending"}>{router.wiringStatus === "wired" ? "verified" : "setup"}</Badge></li>)}</ul> : <EmptyState message="No routers connected." />}</Card><Card title="Arrears" description="Invoice ageing" action={<Link href="/dashboard/invoices" className="text-xs text-zinc-400 hover:text-white">View →</Link>}>{overview.arrears.every((bucket) => bucket.count === 0) ? <EmptyState message="Nothing outstanding." /> : <Table headers={["Bucket", "Count", "Amount"]}>{overview.arrears.map((bucket) => <tr key={bucket.label}><td className="px-3 py-2 text-zinc-300">{bucket.label}</td><td className="px-3 py-2 font-mono tabular text-zinc-400">{bucket.count}</td><td className="px-3 py-2 text-right font-mono tabular text-zinc-200">{formatMoney(bucket.amountMinor)}</td></tr>)}</Table>}</Card><Card title="Revenue by plan" description="Monthly recurring revenue"><BarChart data={overview.revenueByPlan.map((plan) => ({ label: plan.plan, value: Number(plan.mrrMinor / 100n) }))} formatValue={(value) => `KSh ${value.toLocaleString("en-KE")}`} /></Card></div>

    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4 text-sm"><span className="text-zinc-500">New to Tenvik? Follow the operation in order.</span><Link href="/dashboard/setup" className="font-medium text-emerald-300 hover:text-white">Open setup guide →</Link></div>
  </div>;
}
