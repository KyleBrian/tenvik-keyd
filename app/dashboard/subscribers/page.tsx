import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { listSubscribers, subscriberFacts } from "@/lib/data";
import { loadAccessAccounts, loadAccountOptions, describeProvision, formatBytes } from "@/lib/access-accounts";
import { AccessAccountCreateForm } from "@/components/access-account-create-form";
import {
  METRICS,
  selectMetric,
  type SubscriberMetric,
} from "@/lib/subscriber-metrics";
import { SubscriberHealth } from "@/components/subscriber-health";
import { SubscriberRowActions } from "@/components/subscriber-row-actions";
import { formatMoney } from "@/lib/analytics";
import { formatExpiry } from "@/lib/console/format";
import { trialDaysRemaining } from "@/lib/billing/trial";
import {
  Card,
  Table,
  Badge,
  PageHeader,
  EmptyState,
} from "@/components/ui";

export const dynamic = "force-dynamic";

/** One row of the subscriber list, as the data layer returns it. */
type SubscriberRow = Awaited<ReturnType<typeof listSubscribers>>[number];
type AccessAccountRow = Awaited<ReturnType<typeof loadAccessAccounts>>[number];

export default async function SubscribersPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    status?: string;
    metric?: string;
    site?: string;
    billing?: string;
    accessType?: string;
  }>;
}) {
  const { q, status, metric, site, billing, accessType } = await searchParams;
  const session = await requireStaff("/dashboard/subscribers");
  const canCreateUser = session.role !== "accountant";
  const [all, allFacts, accessAccounts, accountOptions] = await Promise.all([
    listSubscribers(session),
    subscriberFacts(session),
    loadAccessAccounts(session.tenantId),
    loadAccountOptions(session.tenantId),
  ]);
  const facts = accessType && accessType !== "all"
    ? allFacts.filter((fact) => all.some((subscriber) => subscriber.id === fact.id && subscriber.accessType === accessType))
    : allFacts;
  const accountsBySubscription = new Map(
    accessAccounts.map((account) => [account.id, account]),
  );

  // The facts behind the panel: the sessions, the money and the periods.
  //
  // They are read once, and both the strip and the table below it are
  // answered from them — so the number on the strip and the rows in the
  // table are the same question asked twice, at the same moment.
  const now = new Date();

  // The metric the operator pressed. An unknown metric is not an error;
  // it is the whole list, because a link from somewhere else may carry a
  // metric this page has since renamed.
  const activeMetric: SubscriberMetric =
    METRICS.some((m) => m.key === metric) || metric === "all"
      ? (metric as SubscriberMetric)
      : "all";

  const inMetric = new Set(
    selectMetric(facts, activeMetric, now).map((f) => f.id),
  );

  // The sites, for the filter. Taken from the subscribers themselves so a
  // site with nobody on it does not clutter the list — an operator is
  // filtering by a place they know has customers.
  const sites = Array.from(
    new Map(
      all
        .filter((s) => s.site)
        .map((s) => [s.site!.id, { id: s.site!.id, name: s.site!.name }]),
    ).values(),
  ).sort((a, b) => a.name.localeCompare(b.name));

  const filtered = all.filter((s) => {
    if (activeMetric !== "all" && !inMetric.has(s.id)) return false;
    if (status && status !== "all" && s.status !== status) return false;
    if (accessType && accessType !== "all" && s.accessType !== accessType) return false;
    if (site && site !== "all" && s.siteId !== site) return false;
    if (billing === "staff" && !s.customer.isStaff) return false;
    if (billing === "billable" && s.customer.isStaff) return false;
    if (!q) return true;
    const needle = q.toLowerCase();
    return (
      s.customer.fullName.toLowerCase().includes(needle) ||
      (s.customer.firstName ?? "").toLowerCase().includes(needle) ||
      (s.customer.lastName ?? "").toLowerCase().includes(needle) ||
      s.customer.accountNumber.toLowerCase().includes(needle) ||
      (s.customer.phone ?? "").includes(needle) ||
      (s.customer.location ?? "").toLowerCase().includes(needle) ||
      s.radiusUsername.toLowerCase().includes(needle) ||
      (s.site?.name ?? "").toLowerCase().includes(needle)
    );
  });

  const metricLabel = METRICS.find((m) => m.key === activeMetric)?.label;

  const filterCount =
    (status && status !== "all" ? 1 : 0) +
    (site && site !== "all" ? 1 : 0) +
    (billing && billing !== "all" ? 1 : 0) +
    (accessType && accessType !== "all" ? 1 : 0);

  return (
    <>
      <PageHeader
        eyebrow="CUSTOMER OPERATIONS"
        title="PPPoE Users"
        description={
          metricLabel
            ? `${filtered.length} shown — ${metricLabel}`
            : `${filtered.length} of ${all.length} shown`
        }
        action={
          canCreateUser ? (
            <Link
              href="/dashboard/subscribers/new"
              className="rounded-panel bg-emerald-500 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700"
            >
              Add user
            </Link>
          ) : undefined
        }
      />

      {/* The strip. Every figure in it is a link into the table below. */}
      <div className="mb-4">
        <SubscriberHealth
          facts={facts}
          activeMetric={activeMetric}
          now={now}
        />
      </div>

      <Card>
        <form method="get" className="mb-4 flex flex-wrap gap-2">
          {activeMetric !== "all" ? (
            <input type="hidden" name="metric" value={activeMetric} />
          ) : null}
          <input
            name="q"
            defaultValue={q ?? ""}
            placeholder="Search name, account, phone, site, RADIUS user"
            className="flex-1 rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus-ring-console focus:border-emerald-500/60"
          />
          <select
            name="status"
            defaultValue={status ?? "all"}
            className="rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
          >
            {["all", "active", "trial", "suspended", "expired", "pending"].map(
              (s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ),
            )}
          </select>
          {sites.length > 0 ? (
            <select
              name="site"
              defaultValue={site ?? "all"}
              className="rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
            >
              <option value="all">All sites</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          ) : null}
          <select
            name="accessType"
            defaultValue={accessType ?? "all"}
            className="rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
          >
            <option value="all">All access types</option>
            <option value="pppoe">PPPoE</option>
            <option value="hotspot">Hotspot</option>
          </select>
          <select
            name="billing"
            defaultValue={billing ?? "all"}
            className="rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
          >
            <option value="all">All accounts</option>
            <option value="billable">Billable</option>
            <option value="staff">Staff (not billed)</option>
          </select>
          <button className="rounded-panel border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-sm font-medium text-zinc-200 hover:border-zinc-700">
            Filter
          </button>
          {activeMetric !== "all" || filterCount > 0 ? (
            <Link
              href="/dashboard/subscribers"
              className="rounded-panel border border-zinc-800 px-3.5 py-2 text-sm text-zinc-500 hover:border-emerald-500/60 hover:text-emerald-400"
            >
              Clear the filters
            </Link>
          ) : null}
        </form>

        {filtered.length === 0 ? (
          <EmptyState
            message={
              all.length === 0
                ? "No users yet."
                : "No users match those filters."
            }
            action={
              all.length === 0 && canCreateUser ? (
                <Link
                  href="/dashboard/subscribers/new"
                  className="rounded-panel bg-emerald-500 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                >
                  Add subscriber
                </Link>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* ON A PHONE A ROW BECOMES A CARD. The table has nine
                columns and a 390px screen cannot hold them, so below
                the medium breakpoint the row is not a row. */}
            <ul className="space-y-2 md:hidden">
              {filtered.map((s) => (
                <SubscriberCard key={s.id} subscriber={s} accessAccount={accountsBySubscription.get(s.id) ?? null} canManage={canCreateUser} />
              ))}
            </ul>

            {/* FROM A TABLET UP: the table. */}
            <div className="hidden md:block">
            <Table
              headers={[
                "Account",
                "Name",
                "Phone",
                "Site",
                "Plan",
                "Status",
                "Access",
                "Login",
                "Network",
                "Period ends",
                "Price",
                "",
              ]}
              columns={[
                {},
                {},
                { hideBelow: "xl" },
                { hideBelow: "xl" },
                { hideBelow: "lg" },
                {},
                { hideBelow: "lg" },
                { hideBelow: "lg" },
                { hideBelow: "lg" },
                { align: "right" },
                { align: "right", numeric: true },
                {},
              ]}
            >
              {filtered.map((s) => {
                const trialDays = s.trialEndsAt
                  ? trialDaysRemaining(s.trialEndsAt)
                  : null;
                const expiry = formatExpiry(s.currentPeriodEnd);

                return (
                  <tr key={s.id} className="transition-colors hover:bg-zinc-800/25">
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <Link
                        href={`/dashboard/subscribers/${s.id}`}
                        className="font-mono text-[12.5px] text-emerald-400 hover:underline"
                      >
                        {s.customer.accountNumber}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-zinc-200">
                      {s.customer.fullName}
                      {s.customer.isStaff ? (
                        <span className="ml-1.5 text-[12px] text-zinc-500">
                          staff
                        </span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-zinc-500">
                      {s.customer.phone ?? "—"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-zinc-500">
                      {s.site?.name ?? "—"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-zinc-500">
                      {s.plan.name}
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge
                        value={
                          s.isTrial
                            ? "trial"
                            : s.suspendReason === "operator_pause"
                              ? "suspended"
                              : s.status
                        }
                      >
                        {s.isTrial
                          ? `Trial${trialDays !== null && trialDays < 0 ? " (ended)" : ""}`
                          : s.suspendReason === "operator_pause"
                            ? "paused"
                            : s.status}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-[11px] uppercase tracking-wide text-zinc-500">
                      {s.accessType === "hotspot" ? "Hotspot" : "PPPoE"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-zinc-400">
                      {accountsBySubscription.get(s.id)?.username ?? "Not provisioned"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-[11px] text-zinc-400">
                      {describeProvision(accountsBySubscription.get(s.id) ?? { provisionState: null, provisionError: null })?.label ?? "Not provisioned"}
                      {accountsBySubscription.get(s.id) ? <span className="ml-1 text-zinc-600">{formatBytes(accountsBySubscription.get(s.id)!.bytesIn + accountsBySubscription.get(s.id)!.bytesOut)}</span> : null}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <div className="flex items-baseline justify-end gap-2">
                        <span className="text-zinc-500">
                          {s.currentPeriodEnd.toISOString().slice(0, 10)}
                        </span>
                        {expiry.tone !== "neutral" ? (
                          <span
                            className={`text-[12px] ${
                              expiry.tone === "bad"
                                ? "text-rose-500"
                                : "text-amber-500"
                            }`}
                          >
                            {expiry.label}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <span className="tabular text-zinc-300">
                        {s.plan.priceMinor === 0n
                          ? "Free"
                          : formatMoney(s.plan.priceMinor)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {canCreateUser ? (
                        <SubscriberRowActions
                          subscriptionId={s.id}
                          status={s.status}
                          suspendReason={s.suspendReason}
                        />
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </Table>
            </div>
          </>
        )}
      </Card>

      {canCreateUser ? (
      <section className="mt-6 border-t border-zinc-800 pt-5">
        <h2 className="text-sm font-semibold text-zinc-100">Network logins</h2>
        <p className="mb-4 mt-1 text-xs text-zinc-500">Manage PPPoE users and Hotspot accounts, including their network credentials.</p>
        <AccessAccountCreateForm
          subscribers={accountOptions.subscribers}
          routers={accountOptions.routers}
        />
      </section>
      ) : null}
    </>
  );
}

/**
 * A subscriber, as a card.
 *
 * ON A PHONE A ROW BECOMES A CARD
 *
 * The table has nine columns. On a 390px screen they cannot all fit, and
 * the old answer was to clip the headers — "STATU" and "RECEI" — which is
 * worse than not having the column at all.
 *
 * So below the medium breakpoint the row is not a row. It is a card:
 * name and status on the top line, the plan and what they pay on the
 * next, the period and the countdown under that. Every figure is still
 * there, and none of it is cut off.
 */
function SubscriberCard({ subscriber: s, accessAccount, canManage }: { subscriber: SubscriberRow; accessAccount: AccessAccountRow | null; canManage: boolean }) {
  const expiry = formatExpiry(s.currentPeriodEnd);
  const trialDays = s.trialEndsAt ? trialDaysRemaining(s.trialEndsAt) : null;

  return (
    <li className="rounded-panel border border-zinc-800 bg-zinc-900 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            href={`/dashboard/subscribers/${s.id}`}
            className="block truncate text-[14px] font-medium text-zinc-100"
          >
            {s.customer.fullName}
          </Link>
          <span className="mt-0.5 block font-mono text-[12px] text-zinc-500">
            {s.customer.accountNumber}
          </span>
        </div>
        <Badge
          value={
            s.isTrial
              ? "trial"
              : s.suspendReason === "operator_pause"
                ? "suspended"
                : s.status
          }
        >
          {s.isTrial
            ? `Trial${trialDays !== null && trialDays < 0 ? " (ended)" : ""}`
            : s.suspendReason === "operator_pause"
              ? "paused"
              : s.status}
        </Badge>
      </div>

      <div className="mt-3 flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-[13px] text-zinc-400">
          {s.plan.name}
        </span>
        <span className="shrink-0 tabular text-[13px] text-zinc-200">
          {s.plan.priceMinor === 0n ? "Free" : formatMoney(s.plan.priceMinor)}
        </span>
      </div>

      <div className="mt-1.5 flex items-baseline justify-between gap-3">
        <span className="text-[12.5px] text-zinc-500">
          Paid until {s.currentPeriodEnd.toISOString().slice(0, 10)}
        </span>
        {expiry.tone !== "neutral" ? (
          <span
            className={`text-[12.5px] ${
              expiry.tone === "bad" ? "text-rose-500" : "text-amber-500"
            }`}
          >
            {expiry.label}
          </span>
        ) : null}
      </div>

      <div className="mt-3 flex items-center justify-between gap-3 text-[12px]">
        <span className="text-zinc-500">{s.accessType === "hotspot" ? "Hotspot" : "PPPoE"} login</span>
        <span className="truncate font-mono text-zinc-300">{accessAccount?.username ?? "Not provisioned"}</span>
      </div>
      <div className="mt-1 flex items-center justify-between gap-3 text-[12px]">
        <span className="text-zinc-500">Network</span>
        <span className="truncate text-zinc-400">
          {describeProvision(accessAccount ?? { provisionState: null, provisionError: null })?.label ?? "Not provisioned"}
        </span>
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-zinc-800 pt-3">
        <span className="text-[12px] text-zinc-500">Account</span>
        {canManage ? (
          <SubscriberRowActions
            subscriptionId={s.id}
            status={s.status}
            suspendReason={s.suspendReason}
          />
        ) : null}
      </div>
    </li>
  );
}
