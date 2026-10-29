import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { listSubscriptions } from "@/lib/data";
import { trialDaysRemaining } from "@/lib/billing/trial";
import { formatMoney } from "@/lib/analytics";
import { Card, Table, Badge, PageHeader, EmptyState } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function SubscriptionsPage() {
  const session = await requireStaff("/dashboard/subscriptions");
  const subs = await listSubscriptions(session);

  return (
    <>
      <PageHeader
        title="Subscriptions"
        description="Active services, free trials and upcoming expiries"
      />

      <Card>
        {subs.length === 0 ? (
          <EmptyState message="No subscriptions yet." />
        ) : (
          <Table
            headers={["Customer", "Plan", "Status", "Period ends", "Trial ends", "Price"]}
          >
            {subs.map((s) => {
              const days = Math.ceil(
                (s.currentPeriodEnd.getTime() - Date.now()) / 86400000,
              );
              const trialDays = s.trialEndsAt
                ? trialDaysRemaining(s.trialEndsAt)
                : null;

              return (
                <tr key={s.id}>
                  <td className="px-3 py-2">
                    <Link
                      href={`/dashboard/subscribers/${s.id}`}
                      className="text-zinc-200 hover:text-emerald-400"
                    >
                      {s.customer.fullName}
                    </Link>
                    <div className="font-mono text-[10px] text-zinc-600">
                      {s.customer.accountNumber}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-zinc-400">{s.plan.name}</td>
                  <td className="px-3 py-2">
                    <Badge value={s.isTrial ? "trial" : s.status} />
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {s.currentPeriodEnd.toISOString().slice(0, 10)}
                    {days >= 0 && days <= 7 && (
                      <span className="ml-1.5 text-[10px] text-amber-400">
                        {days}d
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {s.trialEndsAt
                      ? s.trialEndsAt.toISOString().slice(0, 10)
                      : "—"}
                    {trialDays !== null && (
                      <span
                        className={`ml-1.5 text-[10px] ${
                          trialDays < 0 ? "text-rose-400" : "text-sky-400"
                        }`}
                      >
                        {trialDays < 0 ? "ended" : `${trialDays}d`}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-300">
                    {s.plan.priceMinor === 0n
                      ? "Free"
                      : formatMoney(s.plan.priceMinor)}
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
    </>
  );
}
