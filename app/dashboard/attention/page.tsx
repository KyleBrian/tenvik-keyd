import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import {
  attentionSummary,
  prioritise,
  attentionCount,
  ATTENTION_LINKS,
} from "@/lib/console/insights";
import { formatMoney } from "@/lib/analytics";
import { Card, Kpi, PageHeader, EmptyState } from "@/components/ui";

export const dynamic = "force-dynamic";

/**
 * The action centre.
 *
 * Everything that needs a human, worst first, each with a link to the screen
 * where it can be dealt with. An alert without a next step is a nag, so
 * every row here has one.
 */
export default async function AttentionPage() {
  const session = await requireStaff("/dashboard/attention");
  const items = prioritise(await attentionSummary(session.tenantId));

  const critical = items.filter((item) => item.severity === "bad");
  const warning = items.filter((item) => item.severity === "warn");
  const atRisk = items.reduce((total, item) => total + item.amountMinor, 0n);

  return (
    <>
      <PageHeader
        title="Action centre"
        description="Everything that needs a decision, worst first"
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label="Needs attention"
          value={attentionCount(items)}
          tone={attentionCount(items) > 0 ? "warn" : "good"}
          hint={attentionCount(items) === 0 ? "Nothing outstanding" : "Across every screen"}
        />
        <Kpi
          label="Money at risk"
          value={formatMoney(atRisk)}
          tone={atRisk > 0n ? "bad" : "good"}
          hint="Owed, failed or unmatched"
        />
        <Kpi
          label="Critical"
          value={critical.length}
          tone={critical.length > 0 ? "bad" : "good"}
          hint="A subscriber cannot connect, or money cannot be explained"
        />
        <Kpi
          label="Warning"
          value={warning.length}
          tone={warning.length > 0 ? "warn" : "good"}
          hint="Worth a look today"
        />
      </div>

      <Card title="What needs you" description="Ordered by what it costs you first">
        {items.length === 0 ? (
          <EmptyState message="Nothing needs you today. The billing run is clean, the routers are in step, and nobody is waiting on a setup." />
        ) : (
          <ul className="divide-y divide-zinc-800/70">
            {items.map((item) => {
              const link = ATTENTION_LINKS[item.kind];
              const accent =
                item.severity === "bad"
                  ? "bg-rose-400"
                  : item.severity === "warn"
                    ? "bg-amber-400"
                    : "bg-zinc-600";

              return (
                <li
                  key={item.kind}
                  className="flex items-center gap-4 py-3 first:pt-0 last:pb-0"
                >
                  <span className={`h-2 w-2 shrink-0 rounded-full ${accent}`} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-zinc-200">{item.label}</div>
                    <div className="text-[11px] text-zinc-600">
                      {item.itemCount} {item.itemCount === 1 ? "item" : "items"}
                      {item.amountMinor > 0n
                        ? ` · ${formatMoney(item.amountMinor)}`
                        : ""}
                    </div>
                  </div>
                  {link && (
                    <Link
                      href={link.href}
                      className="shrink-0 rounded-lg border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 transition hover:border-emerald-500/50 hover:text-emerald-300"
                    >
                      {link.label}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
