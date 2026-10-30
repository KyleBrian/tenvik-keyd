import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { attentionSummary, prioritise, attentionCount, ATTENTION_LINKS } from "@/lib/console/insights";
import { formatMoney } from "@/lib/analytics";
import { Card, Kpi, PageHeader, EmptyState, Badge } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function AttentionPage() {
  const session = await requireStaff("/dashboard/attention");
  const items = prioritise(await attentionSummary(session.tenantId));
  const critical = items.filter((item) => item.severity === "bad");
  const warning = items.filter((item) => item.severity === "warn");
  const atRisk = items.reduce((total, item) => total + item.amountMinor, 0n);

  return <div className="flex flex-col gap-7">
    <PageHeader title="Action centre" description="The clearest list of what needs a decision, ordered by operational and financial impact." action={<Link href="/dashboard" className="rounded-xl border border-white/10 bg-white/[0.06] px-4 py-2.5 text-sm text-zinc-200 transition hover:border-emerald-300/30 hover:text-emerald-100">Back to overview</Link>} />
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4"><Kpi label="Items needing action" value={attentionCount(items)} tone={items.length ? "warn" : "good"} hint={items.length ? "Across the operation" : "Nothing outstanding"} /><Kpi label="Money at risk" value={formatMoney(atRisk)} tone={atRisk > 0n ? "bad" : "good"} hint="Owed, failed, or unmatched" /><Kpi label="Critical areas" value={critical.length} tone={critical.length ? "bad" : "good"} hint="Needs a decision now" /><Kpi label="Warnings" value={warning.length} tone={warning.length ? "warn" : "good"} hint="Worth reviewing today" /></div>
    <Card title="What needs you" description="Each row links to the screen that can resolve it.">
      {items.length === 0 ? <EmptyState message="Nothing needs you today. Billing is clean, routers are in step, and no subscriber is waiting on setup." /> : <div className="flex flex-col gap-3">{items.map((item) => { const link = ATTENTION_LINKS[item.kind]; const severity = item.severity === "bad" ? { label: "Critical", className: "border-rose-300/20 bg-rose-300/[0.07] text-rose-200", dot: "bg-rose-400" } : item.severity === "warn" ? { label: "Warning", className: "border-amber-300/20 bg-amber-300/[0.07] text-amber-200", dot: "bg-amber-300" } : { label: "Info", className: "border-white/10 bg-white/[0.04] text-zinc-300", dot: "bg-zinc-500" }; return <div key={item.kind} className="flex flex-col gap-4 rounded-xl border border-white/10 bg-white/[0.025] p-4 transition hover:border-white/20 sm:flex-row sm:items-center sm:p-5"><span className={`size-2 shrink-0 rounded-full ${severity.dot}`} aria-hidden /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h2 className="text-sm font-semibold text-zinc-100">{item.label}</h2><span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${severity.className}`}>{severity.label}</span></div><p className="mt-1.5 text-xs text-zinc-500">{item.itemCount} {item.itemCount === 1 ? "item" : "items"}{item.amountMinor > 0n ? ` · ${formatMoney(item.amountMinor)} in impact` : ""}</p></div>{link && <Link href={link.href} className="inline-flex shrink-0 justify-center rounded-xl border border-white/10 bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-emerald-300/30 hover:bg-emerald-300/10 hover:text-emerald-100">{link.label} →</Link>}</div>; })}</div>}
    </Card>
  </div>;
}
