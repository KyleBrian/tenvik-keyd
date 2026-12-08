import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { listSubscriptions } from "@/lib/data";
import { trialDaysRemaining } from "@/lib/billing/trial";
import { formatMoney } from "@/lib/analytics";
import { Card, Table, Badge, PageHeader, EmptyState } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function SubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<{ renewed?: string; message?: string }>;
}) {
  const session = await requireStaff("/dashboard/subscriptions");
  const subs = await listSubscriptions(session);
  const params = await searchParams;

  return (
    <>
      <PageHeader
        title="Subscriptions"
        description="Active services, free trials and upcoming expiries"
      />

      {params.renewed ? (
        <p
          className={`mb-4 rounded-panel border px-4 py-3 text-sm ${
            params.renewed === "1"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/30 bg-rose-500/10 text-rose-200"
          }`}
        >
          {params.renewed === "1"
            ? "Renewed. The invoice has been issued for the new period."
            : (params.message ?? "That subscription could not be renewed.")}
        </p>
      ) : null}

      <Card>
        {subs.length === 0 ? (
          <EmptyState message="No subscriptions yet." />
        ) : (
          <Table
            headers={[
              "Customer",
              "Plan",
              "Status",
              "Period ends",
              "Trial ends",
              "Price",
              "",
            ]}
          >
            {subs.map((s) => {
              const days = Math.ceil(
                (s.currentPeriodEnd.getTime() - Date.now()) / 86400000,
              );
              const trialDays = s.trialEndsAt
                ? trialDaysRemaining(s.trialEndsAt)
                : null;

              return (
                <tr key={s.id} className="transition-colors hover:bg-zinc-800/25">
                  <td className="px-3 py-2.5">
                    <Link
                      href={`/dashboard/subscribers/${s.id}`}
                      className="text-zinc-200 hover:text-emerald-400"
                    >
                      {s.customer.fullName}
                    </Link>
                    <div className="font-mono text-[10px] text-zinc-500">
                      {s.customer.accountNumber}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-zinc-400">{s.plan.name}</td>
                  <td className="px-3 py-2.5">
                    <Badge value={s.isTrial ? "trial" : s.status} />
                  </td>
                  <td className="px-3 py-2.5 font-mono text-zinc-400">
                    {s.currentPeriodEnd.toISOString().slice(0, 10)}
                    {days >= 0 && days <= 7 && (
                      <span className="ml-1.5 text-[10px] text-amber-500">
                        {days}d
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-zinc-400">
                    {s.trialEndsAt
                      ? s.trialEndsAt.toISOString().slice(0, 10)
                      : "—"}
                    {trialDays !== null && (
                      <span
                        className={`ml-1.5 text-[10px] ${
                          trialDays < 0 ? "text-rose-500" : "text-emerald-400"
                        }`}
                      >
                        {trialDays < 0 ? "ended" : `${trialDays}d`}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-zinc-300">
                    {s.plan.priceMinor === 0n
                      ? "Free"
                      : formatMoney(s.plan.priceMinor)}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {/* The renew button only appears when the period has
                        ended. Renewing a current subscription would bill
                        twice for the same period, and the API refuses it
                        anyway — so the button is not offered. */}
                    {days < 0 && !s.isTrial && s.status !== "suspended" ? (
                      <form
                        action="/api/subscriptions/renew"
                        method="post"
                        className="inline"
                      >
                        <input
                          type="hidden"
                          name="subscriptionId"
                          value={s.id}
                        />
                        <button
                          type="submit"
                          className="rounded-panel border border-zinc-700 px-2.5 py-1 text-[11px] text-zinc-300 transition-colors hover:border-emerald-500/50 hover:text-emerald-400"
                        >
                          Renew
                        </button>
                      </form>
                    ) : null}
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
