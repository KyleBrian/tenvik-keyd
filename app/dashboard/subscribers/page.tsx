import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { listSubscribers } from "@/lib/data";
import { formatMoney } from "@/lib/analytics";
import { trialDaysRemaining } from "@/lib/billing/trial";
import {
  Card,
  Table,
  Badge,
  PageHeader,
  EmptyState,
} from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function SubscribersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string }>;
}) {
  const { q, status } = await searchParams;
  const session = await requireStaff("/dashboard/subscribers");
  const all = await listSubscribers(session);

  const filtered = all.filter((s) => {
    if (status && status !== "all" && s.status !== status) return false;
    if (!q) return true;
    const needle = q.toLowerCase();
    return (
      s.customer.fullName.toLowerCase().includes(needle) ||
      s.customer.accountNumber.toLowerCase().includes(needle) ||
      (s.customer.phone ?? "").includes(needle) ||
      s.radiusUsername.toLowerCase().includes(needle)
    );
  });

  return (
    <>
      <PageHeader
        title="Subscribers"
        description={`${filtered.length} of ${all.length} shown`}
        action={
          <Link
            href="/dashboard/subscribers/new"
            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500"
          >
            Add subscriber
          </Link>
        }
      />

      <Card>
        <form method="get" className="mb-4 flex flex-wrap gap-2">
          <input
            name="q"
            defaultValue={q ?? ""}
            placeholder="Search name, account, phone, RADIUS user"
            className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-600/60"
          />
          <select
            name="status"
            defaultValue={status ?? "all"}
            className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-100"
          >
            {["all", "active", "trial", "suspended", "expired", "pending"].map(
              (s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ),
            )}
          </select>
          <button className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-700">
            Filter
          </button>
        </form>

        {filtered.length === 0 ? (
          <EmptyState
            message={
              all.length === 0
                ? "No subscribers yet. Add the first one to get started."
                : "No subscribers match those filters."
            }
            action={
              all.length === 0 ? (
                <Link
                  href="/dashboard/subscribers/new"
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm text-white"
                >
                  Add subscriber
                </Link>
              ) : undefined
            }
          />
        ) : (
          <Table
            headers={[
              "Account",
              "Name",
              "Phone",
              "Plan",
              "Status",
              "Period ends",
              "Price",
            ]}
          >
            {filtered.map((s) => {
              const daysLeft = Math.ceil(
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
                      className="font-mono text-emerald-400 hover:underline"
                    >
                      {s.customer.accountNumber}
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-zinc-200">
                    {s.customer.fullName}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {s.customer.phone ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-zinc-400">{s.plan.name}</td>
                  <td className="px-3 py-2">
                    <Badge
                      value={s.isTrial ? "trial" : s.status}
                    >
                      {s.isTrial
                        ? `Trial${trialDays !== null && trialDays < 0 ? " (ended)" : ""}`
                        : s.status}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 text-zinc-400">
                    {s.currentPeriodEnd.toISOString().slice(0, 10)}
                    {daysLeft >= 0 && daysLeft <= 7 && (
                      <span className="ml-1.5 text-[10px] text-amber-400">
                        {daysLeft}d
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
