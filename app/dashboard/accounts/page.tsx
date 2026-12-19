import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import {
  describeProvision,
  filterAccounts,
  formatAccountDate,
  formatBytes,
  loadAccessAccounts,
  loadAccountOptions,
  parseAccountFilters,
  summariseAccounts,
  type AccountStatus,
} from "@/lib/access-accounts";
import { PanelProblem } from "@/components/panel-status";
import { loadTogether } from "@/lib/safe-load";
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
 * ONE ROW IS A LINE, NOT A TOOLBAR
 *
 * Every account used to carry five buttons and a password form in its own
 * row. A list of forty accounts was a wall of buttons, and the reader
 * could not find the account they came for. The row now says what the
 * account is and opens it; the buttons live on the account's own page,
 * one per action, where there is room to say what each one does.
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

  const loaded = await loadTogether([
    loadAccessAccounts(session.tenantId),
    loadAccountOptions(session.tenantId),
  ] as const);

  const header = (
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
  );

  if (!loaded.ok) {
    return (
      <>
        {header}
        <PanelProblem label="Access accounts" />
      </>
    );
  }

  const [accounts, options] = loaded.value;

  const shown = filterAccounts(accounts, filters);
  const summary = summariseAccounts(accounts);

  return (
    <>
      {header}

      <StatStrip
        className="mb-6 lg:!grid-cols-3 xl:!grid-cols-6"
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
        className="mb-6"
        title="Find an account"
        description="The list is a link: whatever is set here is in the address bar"
        bodyClassName="gap-3"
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
              className="rounded-panel bg-emerald-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-600"
            >
              Apply the filters
            </button>

            <Link
              href="/dashboard/accounts"
              className="rounded-panel border border-zinc-800 px-3 py-2 text-sm text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-100"
            >
              Clear
            </Link>
          </div>
        </form>
      </Card>

      <Card
        className="mb-6"
        title="Accounts"
        description={
          accounts.length === 0
            ? "No access accounts have been created yet."
            : shown.length === accounts.length
              ? "Every account on this platform. Open one to see it in full, or to change it."
              : `${shown.length} of ${accounts.length} accounts. Open one to see it in full, or to change it.`
        }
      >
        {shown.length === 0 ? (
          <EmptyState
            message={
              accounts.length === 0
                ? "There are no access accounts yet. Create one below, or add an account from a subscriber."
                : "No account matches those filters. Clear them and try again."
            }
          />
        ) : (
          <Table
            headers={[
              "Account",
              "Subscriber",
              "Plan",
              "State",
              "Password",
              "Last seen",
              "Bytes in / out",
              "",
            ]}
            columns={[
              {},
              {},
              { hideBelow: "lg" },
              {},
              { hideBelow: "md" },
              { hideBelow: "sm" },
              { align: "right", hideBelow: "lg" },
              { align: "right" },
            ]}
          >
            {shown.map((account) => (
              <tr key={account.id} className="group">
                <td className="px-3 py-2.5">
                  <Link
                    href={`/dashboard/accounts/${account.id}`}
                    className="font-mono text-[13px] text-zinc-100 underline-offset-2 group-hover:text-emerald-300 group-hover:underline"
                  >
                    {account.username}
                  </Link>
                  <div className="mt-1">
                    <Badge value={account.accessType} />
                  </div>
                </td>

                <td className="px-3 py-2.5">
                  <span className="text-zinc-300">
                    {account.subscriberName ?? "unassigned"}
                  </span>
                  <div className="font-mono text-[10px] text-zinc-500">
                    {account.accountNumber ?? "—"}
                  </div>
                </td>

                <td className="px-3 py-2.5 text-zinc-400">{account.planName}</td>

                <td className="px-3 py-2.5">
                  <StatusBadge status={account.status} />
                  <ProvisionLine state={account.provisionState} error={account.provisionError} />
                </td>

                <td className="px-3 py-2.5 text-[11px]">
                  {account.hasPassword ? (
                    <span className="text-emerald-400">set</span>
                  ) : (
                    <span className="text-amber-500">not set</span>
                  )}
                </td>

                <td className="px-3 py-2.5 text-[11px] text-zinc-400">
                  {account.lastLoginAt ? (
                    <>
                      {formatAccountDate(account.lastLoginAt)}
                      <div className="text-[10px] text-zinc-500">
                        {account.lastSeenRouter ?? "—"}
                      </div>
                    </>
                  ) : (
                    <span className="text-zinc-600">never</span>
                  )}
                </td>

                <td className="px-3 py-2.5 text-right font-mono text-[11px] text-zinc-400 tabular">
                  {formatBytes(account.bytesIn)} / {formatBytes(account.bytesOut)}
                </td>

                <td className="px-3 py-2.5 text-right">
                  <Link
                    href={`/dashboard/accounts/${account.id}`}
                    className="whitespace-nowrap text-[11px] text-zinc-400 underline-offset-2 transition-colors hover:text-emerald-300 hover:underline"
                  >
                    Open
                  </Link>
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

/**
 * A second, quieter line under the state: what the routers have.
 *
 * It is not the account's state — an active account is active whether or
 * not a router was reachable — so it does not wear a second badge. It is
 * one word, and the word for a router that was switched off is "Offline",
 * not "failed".
 */
function ProvisionLine({
  state,
  error,
}: {
  state: string | null;
  error: string | null;
}) {
  const reading = describeProvision({ provisionState: state, provisionError: error });
  if (!reading) return null;

  const tone =
    reading.tone === "warn"
      ? "text-amber-500/90"
      : reading.tone === "good"
        ? "text-zinc-500"
        : "text-zinc-500";

  return <div className={`mt-1 text-[10px] ${tone}`}>{reading.label}</div>;
}
