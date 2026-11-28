import { requireStaff } from "@/lib/auth";
import {
  filterAccounts,
  formatAccountDate,
  formatBytes,
  loadAccessAccounts,
  loadAccountOptions,
  parseAccountFilters,
  summariseAccounts,
  type AccountStatus,
} from "@/lib/access-accounts";
import {
  Badge,
  Card,
  EmptyState,
  Input,
  PageHeader,
  Select,
  StatStrip,
  Table,
} from "@/components/ui";
import { AccessAccountActions } from "@/components/access-account-actions";
import { AccessAccountCreateForm } from "@/components/access-account-create-form";

export const dynamic = "force-dynamic";

/**
 * The access accounts.
 *
 * The username and the password every subscriber dials in with, and the
 * state of each one: who it belongs to, whether it can connect, when it
 * was last seen on the network, and where the password is.
 *
 * WHY THIS IS NOT THE ROUTER SCREEN
 *
 * /dashboard/access is the router's view: it reads the MikroTik and
 * compares what is on the box with what the platform expects. It answers
 * "is the router in step with the records".
 *
 * This is the operator's view. It answers "which accounts do I have, which
 * of them are switched off, and what is the password for the customer who
 * has just phoned" — and it has to answer those questions when the router
 * is down, which is exactly when they are asked. So the two screens are
 * separate, and this one reads the platform's own records.
 *
 * THE FILTERS ARE IN THE URL
 *
 * A filter is a GET, so the list is a link. An operator can send a
 * colleague "the accounts at Westlands that have never logged in" and the
 * colleague opens the same list. The form is a plain form: it works with
 * JavaScript switched off, on a phone in a server room, on the way to a
 * customer whose line is down.
 */
export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    site?: string;
    plan?: string;
    never?: string;
    q?: string;
    accessType?: string;
  }>;
}) {
  const session = await requireStaff("/dashboard/accounts");
  const params = await searchParams;

  const filters = parseAccountFilters(params);

  const [accounts, options] = await Promise.all([
    loadAccessAccounts(session.tenantId),
    loadAccountOptions(session.tenantId),
  ]);

  const shown = filterAccounts(accounts, filters);
  const summary = summariseAccounts(accounts);

  // Reading a password back is for the roles that own the subscriber
  // relationship. A technician may reset a password; only an administrator
  // or a manager may read one.
  const canReveal = session.role === "admin" || session.role === "manager";

  return (
    <>
      <PageHeader
        title="Access accounts"
        description="The username and password every subscriber dials in with, and what each one has been doing"
        action={
          <a
            href="/dashboard/access"
            className="text-[12px] text-zinc-400 underline-offset-2 hover:text-zinc-100 hover:underline"
          >
            Compare against the routers
          </a>
        }
      />

      <StatStrip
        className="mb-4"
        stats={[
          {
            label: "Accounts",
            value: summary.total,
            hint: "Every account on this platform",
          },
          {
            label: "Active",
            value: summary.active,
            tone: summary.active > 0 ? "good" : "neutral",
            hint: "In service and projected",
          },
          {
            label: "Disabled",
            value: summary.disabled,
            tone: summary.disabled > 0 ? "warn" : "neutral",
            hint: "Switched off, or suspended",
          },
          {
            label: "Never logged in",
            value: summary.neverLoggedIn,
            tone: summary.neverLoggedIn > 0 ? "warn" : "good",
            hint: "Never seen on the network",
          },
          {
            label: "New this week",
            value: summary.newThisWeek,
            hint: "Created in the last seven days",
          },
          {
            label: "Total bytes",
            value: formatBytes(summary.bytesIn + summary.bytesOut),
            hint: "In and out, over every session",
          },
        ]}
      />

      <Card
        className="mb-4"
        title="Filters"
        description="The list is a link: whatever is set here is in the address bar"
      >
        <form method="get" action="/dashboard/accounts" className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select
              label="State"
              name="status"
              defaultValue={filters.status}
              options={[
                { value: "all", label: "Every account" },
                { value: "active", label: "Active" },
                { value: "disabled", label: "Disabled" },
                { value: "expired", label: "Expired" },
                { value: "unknown", label: "Unknown" },
              ]}
            />

            <Select
              label="Site"
              name="site"
              defaultValue={filters.siteId ?? ""}
              options={[
                { value: "", label: "Every site" },
                ...options.sites.map((site) => ({
                  value: site.id,
                  label: site.name,
                })),
              ]}
            />

            <Select
              label="Plan"
              name="plan"
              defaultValue={filters.planId ?? ""}
              options={[
                { value: "", label: "Every plan" },
                ...options.plans.map((plan) => ({
                  value: plan.id,
                  label: plan.name,
                })),
              ]}
            />

            <Select
              label="Access type"
              name="accessType"
              defaultValue={filters.accessType ?? ""}
              options={[
                { value: "", label: "Both kinds" },
                { value: "pppoe", label: "PPPoE secrets" },
                { value: "hotspot", label: "Hotspot users" },
              ]}
            />
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[16rem] flex-1">
              <Input
                label="Search"
                name="q"
                defaultValue={filters.search}
                placeholder="username or subscriber name"
                hint="The username, the subscriber's name or their account number"
              />
            </div>

            <label className="flex items-center gap-2 pb-2 text-[12px] text-zinc-400">
              <input
                type="checkbox"
                name="never"
                value="1"
                defaultChecked={filters.neverLoggedIn}
                className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 accent-emerald-600"
              />
              Only accounts that have never logged in
            </label>

            <button
              type="submit"
              className="rounded-panel bg-emerald-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500"
            >
              Apply the filters
            </button>

            <a
              href="/dashboard/accounts"
              className="rounded-panel border border-zinc-800 px-3 py-2 text-sm text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-100"
            >
              Clear
            </a>
          </div>
        </form>
      </Card>

      <Card
        className="mb-4"
        title="Accounts"
        description={
          shown.length === accounts.length
            ? "Every account on this platform"
            : `${shown.length} of ${accounts.length} accounts`
        }
      >
        {shown.length === 0 ? (
          <EmptyState message="No account matches those filters. Clear them and try again." />
        ) : (
          <Table
            headers={[
              "Account",
              "Subscriber",
              "Plan",
              "State",
              "Password",
              "Last login",
              "Sessions",
              "Bytes in / out",
              "Last seen",
              "Password changed",
              "",
            ]}
          >
            {shown.map((account) => (
              <tr key={account.id}>
                <td className="px-3 py-2">
                  <span className="font-mono text-zinc-200">{account.username}</span>
                  <div className="mt-0.5">
                    <Badge value={account.accessType} />
                  </div>
                </td>

                <td className="px-3 py-2">
                  <span className="text-zinc-300">
                    {account.subscriberName ?? "unassigned"}
                  </span>
                  <div className="font-mono text-[10px] text-zinc-500">
                    {account.accountNumber ?? "—"}
                  </div>
                </td>

                <td className="px-3 py-2 text-zinc-400">{account.planName}</td>

                <td className="px-3 py-2">
                  <StatusBadge status={account.status} />
                </td>

                <td className="px-3 py-2">
                  {account.hasPassword ? (
                    <span className="text-[11px] text-emerald-400">set</span>
                  ) : (
                    <span className="text-[11px] text-amber-500">not set</span>
                  )}
                  {account.provisionState ? (
                    <div className="text-[10px] text-zinc-500">
                      {account.provisionState}
                    </div>
                  ) : null}
                </td>

                <td className="px-3 py-2 text-[11px] text-zinc-400">
                  {formatAccountDate(account.lastLoginAt)}
                </td>

                <td className="px-3 py-2 font-mono text-zinc-400 tabular">
                  {account.sessions}
                </td>

                <td className="px-3 py-2 font-mono text-[11px] text-zinc-400 tabular">
                  {formatBytes(account.bytesIn)} / {formatBytes(account.bytesOut)}
                </td>

                <td className="px-3 py-2 text-[11px] text-zinc-400">
                  {account.lastSeenRouter ? (
                    <>
                      {account.lastSeenRouter}
                      <div className="text-[10px] text-zinc-500">
                        {account.lastSeenSite ?? account.siteName ?? "—"}
                      </div>
                    </>
                  ) : (
                    <span className="text-zinc-600">never</span>
                  )}
                </td>

                <td className="px-3 py-2 text-[11px] text-zinc-400">
                  {formatAccountDate(account.passwordChangedAt)}
                </td>

                <td className="px-3 py-2">
                  <AccessAccountActions
                    accountId={account.id}
                    username={account.username}
                    status={account.status}
                    hasPassword={account.hasPassword}
                    canReveal={canReveal}
                  />
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card
        title="Create an access account"
        description="A username, a password and a subscriber. The platform encrypts the password and provisions the account the way it does for any other subscriber."
      >
        {options.subscribers.length === 0 ? (
          <EmptyState message="There are no subscribers yet. Add one first, then give them an account." />
        ) : (
          <AccessAccountCreateForm
            subscribers={options.subscribers}
            routers={options.routers}
          />
        )}
      </Card>
    </>
  );
}

/**
 * The state of an account.
 *
 * The UI kit's badge tones are fixed, so the mapping is here rather than
 * in the kit: a disabled account is a deliberate state, which is why it
 * wears the attention colour rather than the danger one, and an expired
 * account wears the danger colour because there is nothing left to do
 * about it.
 */
function StatusBadge({ status }: { status: AccountStatus }) {
  const tone = {
    active: "active",
    disabled: "pending",
    expired: "expired",
    unknown: "unknown",
  }[status];

  const label = {
    active: "active",
    disabled: "disabled",
    expired: "expired",
    unknown: "unknown",
  }[status];

  return <Badge value={tone}>{label}</Badge>;
}
