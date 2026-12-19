import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { getSubscriber } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { listPlans, listSites } from "@/lib/data";
import { formatMoney } from "@/lib/analytics";
import { trialDaysRemaining } from "@/lib/billing/trial";
import { projectPlanToAttributes } from "@/lib/radius/provisioner";
import { Card, Table, Badge } from "@/components/ui";
import { SubscriberEditForm } from "@/components/subscriber-edit-form";
import { RadiusReadBack } from "@/components/radius-readback";
import { PanelProblem } from "@/components/panel-status";
import { loadTogether } from "@/lib/safe-load";
import { SubscriberConnection } from "@/components/subscriber-connection";
import { DetailTabs } from "@/components/console/detail-tabs";
import { SubscriberActionsMenu } from "@/components/console/subscriber-actions-menu";
import { PlanDialog } from "@/components/console/plan-dialog";
import { DangerZone } from "@/components/console/danger-zone";
import { parseDetailTab } from "@/lib/console/tabs";
import { formatExpiry } from "@/lib/console/format";
import { loadAccessAccounts, loadAccountOptions, formatBytes } from "@/lib/access-accounts";
import { AccessAccountActions } from "@/components/access-account-actions";
import { AccessAccountCreateForm } from "@/components/access-account-create-form";

export const dynamic = "force-dynamic";

/**
 * One subscriber's account.
 *
 * This is the screen an operator is on when a customer rings: "my internet
 * is down", "I paid but I am still locked out", "I overpaid last month".
 * Every one of those questions is answered here, and every action that
 * could follow is on the same page.
 *
 * WHAT IS ON IT
 * -------------
 *   Header    — who they are, what they are on, what they owe, and the two
 *               actions an operator reaches for, in one line.
 *   Tabs      — Overview (who and what), Billing (what they owe), Network
 *               (what the routers know), Edit (what can be changed).
 *
 * The page used to be ten cards stacked down the screen, with the same
 * data repeated in three of them — the name appeared in the header, in
 * "Account" and in "First / last". The tabs are the fix: each thing is in
 * one place, and the reader scrolls only when they mean to.
 */
export default async function SubscriberDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; renewed?: string; message?: string }>;
}) {
  const { id } = await params;
  const { tab, renewed, message } = await searchParams;
  const activeTab = parseDetailTab(tab);

  const session = await requireStaff(`/dashboard/subscribers/${id}`);
  const loaded = await loadTogether([
    getSubscriber(session, id),
    listPlans(session),
    listSites(session),
    loadAccessAccounts(session.tenantId),
    loadAccountOptions(session.tenantId),
  ] as const);

  if (!loaded.ok) {
    return <PanelProblem label="Subscriber" />;
  }

  const [sub, plans, sites, accessAccounts, accountOptions] = loaded.value;

  if (!sub) notFound();
  const accessAccount = accessAccounts.find((account) => account.id === sub.id && account.accessType === sub.accessType) ?? null;
  const canRevealAccessPassword = session.role === "admin" || session.role === "manager";

  // The money: what is owed, what is overpaid, and the payments with the
  // split of each one.
  const money = await loadTogether([
    withTenant(
    session.tenantId,
    async (tx) => {
      const [payments, invoices, allocations, site] = await Promise.all([
        tx.paymentIntent.findMany({
          where: { customerId: sub.customerId },
          orderBy: { createdAt: "desc" },
          take: 20,
        }),
        tx.invoice.findMany({
          where: { customerId: sub.customerId },
          orderBy: { issuedAt: "desc" },
          take: 10,
        }),
        tx.paymentAllocation.findMany({
          where: { customerId: sub.customerId },
          orderBy: { createdAt: "desc" },
          take: 50,
          include: { invoice: { select: { number: true } } },
        }),
        sub.siteId
          ? tx.site.findFirst({
              where: { id: sub.siteId, tenantId: session.tenantId },
            })
          : Promise.resolve(null),
      ]);
      return [payments, invoices, allocations, site] as const;
    },
    ),
  ] as const);

  if (!money.ok) {
    return <PanelProblem label="Subscriber" />;
  }

  const [[payments, invoices, allocations, site]] = money.value;

  const outstanding = invoices
    .filter((i) => i.status === "open" || i.status === "overdue")
    .reduce((sum, i) => sum + (i.totalMinor - i.amountPaidMinor), 0n);

  const credit = sub.customer.creditBalanceMinor;

  const attrs = projectPlanToAttributes(
    {
      downloadKbps: sub.plan.downloadKbps,
      uploadKbps: sub.plan.uploadKbps,
      dataCapBytes: sub.plan.dataCapBytes,
    },
    sub.plan.radiusVendor as "mikrotik",
  );

  const trialDays = sub.trialEndsAt ? trialDaysRemaining(sub.trialEndsAt) : null;
  const expiry = formatExpiry(sub.currentPeriodEnd);

  // The days since the service went live — "how long have we had them".
  const daysSinceInstall = Math.max(
    0,
    Math.floor((Date.now() - sub.installedAt.getTime()) / 86400000),
  );

  // The split of a payment, keyed by the payment it came from.
  const allocationsByPayment = new Map<string, typeof allocations>();
  for (const allocation of allocations) {
    const list = allocationsByPayment.get(allocation.paymentIntentId) ?? [];
    list.push(allocation);
    allocationsByPayment.set(allocation.paymentIntentId, list);
  }

  const statusLabel = sub.isTrial
    ? "Trial"
    : sub.suspendReason === "operator_pause"
      ? "Paused"
      : sub.status.replace(/_/g, " ");

  return (
    <>
      <header className="mb-5">
        <div className="mb-3">
          <Link
            href="/dashboard/subscribers"
            className="text-[13px] text-zinc-500 hover:text-zinc-100"
          >
            ← All users
          </Link>
        </div>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-display text-[26px] font-semibold leading-[1.1] tracking-[-0.03em] text-zinc-50 sm:text-[32px]">
                {sub.customer.fullName}
              </h1>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-[12px] font-medium text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {statusLabel}
              </span>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] text-zinc-500">
              <span className="font-mono text-[12.5px] text-zinc-400">
                {sub.customer.accountNumber}
              </span>
              <span>{sub.plan.name}</span>
              <span>Paid until {expiry.label}</span>
              <span>
                Owes{" "}
                <span
                  className={
                    outstanding > 0n ? "text-amber-500" : "text-zinc-400"
                  }
                >
                  {outstanding > 0n ? formatMoney(outstanding) : "nothing"}
                </span>
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <SubscriberActionsMenu
              subscriptionId={sub.id}
              status={sub.status}
              suspendReason={sub.suspendReason}
              isStaff={sub.customer.isStaff}
              accountNumber={sub.customer.accountNumber}
              currentPeriodEnd={sub.currentPeriodEnd.toISOString()}
              canRenew={["admin", "manager", "accountant"].includes(session.role)}
              isTrial={sub.isTrial}
            />
          </div>
        </div>

        {sub.customer.isStaff ? (
          <p className="mt-4 rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 text-[12.5px] text-zinc-500">
            Staff account — on the network, not billed.
          </p>
        ) : null}

        {renewed ? (
          <p
            role="status"
            className={`mt-4 rounded-panel border px-3 py-2 text-[12.5px] ${
              renewed === "1"
                ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-300"
                : "border-rose-500/30 bg-rose-500/5 text-rose-300"
            }`}
          >
            {renewed === "1"
              ? "Subscription renewed and the new invoice was issued."
              : message ?? "The subscription could not be renewed."}
          </p>
        ) : null}

        <div className="mt-5">
          <DetailTabs id={sub.id} active={activeTab} />
        </div>
      </header>

      {activeTab === "overview" ? (
        <div className="grid items-start gap-4 lg:grid-cols-3">
          <Card title="Account">
            <dl className="space-y-2 text-sm">
              <Row
                label="Account number"
                value={sub.customer.accountNumber}
                mono
              />
              <Row label="Phone" value={sub.customer.phone ?? "—"} />
              <Row label="Email" value={sub.customer.email ?? "—"} />
              <Row label="Location" value={sub.customer.location ?? "—"} />
              <Row
                label="Coordinates"
                value={
                  sub.customer.latitude !== null &&
                  sub.customer.longitude !== null
                    ? `${sub.customer.latitude.toFixed(4)}, ${sub.customer.longitude.toFixed(4)}`
                    : "—"
                }
                mono
              />
              <Row label="Site" value={site ? site.name : "not set"} />
              <Row label="KRA PIN" value={sub.customer.kraPin ?? "not set"} mono />
              <Row
                label="Billed"
                value={sub.customer.isStaff ? "no — staff" : "yes, monthly"}
              />
            </dl>
          </Card>

          <Card title="Service">
            <dl className="space-y-2 text-sm">
              <Row
                label="Package"
                value={
                  <span className="flex items-center justify-end gap-2">
                    {sub.plan.name}
                  </span>
                }
              />
              <Row
                label="Price"
                value={
                  sub.plan.priceMinor === 0n
                    ? "Free"
                    : `${formatMoney(sub.plan.priceMinor)} / month`
                }
              />
              <Row
                label="Paid until"
                value={
                  // Outside the warning window the label IS the date, so
                  // showing both would print the date twice.
                  expiry.tone === "neutral"
                    ? sub.currentPeriodEnd.toISOString().slice(0, 10)
                    : `${sub.currentPeriodEnd.toISOString().slice(0, 10)} (${expiry.label})`
                }
              />
              <Row
                label="Installed"
                value={`${sub.installedAt.toISOString().slice(0, 10)} (${daysSinceInstall}d ago)`}
              />
              <Row label="Auto-renew" value={sub.autoRenew ? "yes" : "no"} />
              {trialDays !== null ? (
                <Row
                  label="Trial ends"
                  value={`${sub.trialEndsAt!.toISOString().slice(0, 10)} (${trialDays < 0 ? "ended" : `${trialDays}d left`})`}
                />
              ) : null}
              <Row
                label="Connected"
                value={
                  sub.connectionType
                    ? sub.connectionType.replace(/_/g, " ")
                    : "not set"
                }
              />
            </dl>
          </Card>

          <Card title="Money" description="What they owe and what they have paid">
            <dl className="space-y-2 text-sm">
              <Row
                label="Owes"
                value={
                  outstanding > 0n ? (
                    <span className="text-amber-500">{formatMoney(outstanding)}</span>
                  ) : (
                    <span className="text-emerald-400">nothing</span>
                  )
                }
              />
              <Row
                label="Credit"
                value={
                  credit > 0n ? (
                    <span className="text-emerald-400">{formatMoney(credit)}</span>
                  ) : (
                    "—"
                  )
                }
              />
              {credit > 0n ? (
                <p className="pt-1 text-[12px] text-zinc-500">
                  Held as credit. Applied to the next invoice.
                </p>
              ) : null}
              <Row
                label="Invoices"
                value={`${invoices.filter((i) => i.status === "paid").length} paid of ${invoices.length}`}
              />
            </dl>
          </Card>
        </div>
      ) : null}

      {activeTab === "billing" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Bills">
            {invoices.length === 0 ? (
              <p className="py-6 text-center text-sm text-zinc-500">
                No invoices yet.
              </p>
            ) : (
              <Table
                headers={["Number", "Total", "Paid", "Status", "Issued"]}
                columns={[
                  {},
                  { align: "right", numeric: true },
                  { align: "right", numeric: true },
                  {},
                  {},
                ]}
              >
                {invoices.map((invoice) => (
                  <tr key={invoice.id} className="transition-colors hover:bg-zinc-800/25">
                    <td className="px-3 py-2.5 font-mono text-[12.5px] text-zinc-200">
                      {invoice.number}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular text-zinc-300">
                      {formatMoney(invoice.totalMinor)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular text-zinc-400">
                      {formatMoney(invoice.amountPaidMinor)}
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge value={invoice.status} />
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[12px] text-zinc-500">
                      {invoice.issuedAt.toISOString().slice(0, 10)}
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>

          <Card
            title="Payments"
            description="What each payment settled, and what it left behind"
          >
            {payments.length === 0 ? (
              <p className="py-6 text-center text-sm text-zinc-500">
                No payment attempts yet.
              </p>
            ) : (
              <Table
                headers={["Amount", "Applied to", "Status", "Receipt", "Date"]}
                columns={[
                  { align: "right", numeric: true },
                  {},
                  {},
                  {},
                  {},
                ]}
              >
                {payments.map((payment) => {
                  const slices = allocationsByPayment.get(payment.id) ?? [];
                  const applied = slices
                    .filter((s) => s.kind === "invoice")
                    .map((s) =>
                      s.invoice?.number
                        ? `${s.invoice.number} (${formatMoney(s.amountMinor)})`
                        : null,
                    )
                    .filter((v): v is string => v !== null);
                  const creditSlice = slices.find((s) => s.kind === "credit");

                  return (
                    <tr key={payment.id} className="transition-colors hover:bg-zinc-800/25">
                      <td className="px-3 py-2.5 text-right tabular text-zinc-200">
                        {formatMoney(payment.amountMinor)}
                      </td>
                      <td className="px-3 py-2.5 text-zinc-400">
                        {applied.length > 0 ? (
                          applied.join(", ")
                        ) : slices.length === 0 ? (
                          <span className="text-zinc-600">not yet applied</span>
                        ) : (
                          <span className="text-zinc-600">—</span>
                        )}
                        {creditSlice ? (
                          <span className="block text-[12px] text-zinc-500">
                            {formatMoney(creditSlice.amountMinor)} held as credit
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <Badge value={payment.status} />
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[12px] text-zinc-500">
                        {payment.mpesaReceiptNumber ?? "—"}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[12px] text-zinc-500">
                        {payment.createdAt.toISOString().slice(0, 10)}
                      </td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Card>
        </div>
      ) : null}

      {activeTab === "network" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card
            title="RADIUS projection"
            description="What the network will be told"
          >
            <Table headers={["Attribute", "Value"]}>
              {attrs.map((a) => (
                <tr key={a.attribute}>
                  <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400">
                    {a.attribute}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11.5px] text-emerald-400">
                    {a.value}
                  </td>
                </tr>
              ))}
              <tr>
                <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400">
                  Session-Timeout
                </td>
                <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-500">
                  per plan
                </td>
              </tr>
            </Table>
          </Card>

          <Card
            title="What FreeRADIUS holds"
            description="Read the account back and compare it"
          >
            <RadiusReadBack subscriptionId={sub.id} />
          </Card>

          {accessAccount ? (
            <Card
              title={sub.accessType === "hotspot" ? "Hotspot login" : "PPPoE login"}
              description="Credential state, usage, provisioning and actions for this user's network login"
            >
              <div className="mb-4 grid gap-2 text-xs text-zinc-400 sm:grid-cols-3">
                <div><span className="text-zinc-600">Username</span><div className="mt-1 font-mono text-zinc-100">{accessAccount.username}</div></div>
                <div><span className="text-zinc-600">Network state</span><div className="mt-1 text-zinc-100">{accessAccount.status}</div></div>
                <div><span className="text-zinc-600">Traffic</span><div className="mt-1 text-zinc-100">{accessAccount.sessions} sessions · {formatBytes(accessAccount.bytesIn)} in / {formatBytes(accessAccount.bytesOut)} out</div></div>
              </div>
              {session.role === "accountant" ? (
                <p className="text-xs text-zinc-500">Credential actions are restricted to network operators.</p>
              ) : (
                <AccessAccountActions
                  accountId={accessAccount.id}
                  username={accessAccount.username}
                  status={accessAccount.status}
                  hasPassword={accessAccount.hasPassword}
                  canReveal={canRevealAccessPassword}
                />
              )}
            </Card>
          ) : session.role === "accountant" ? (
            <Card title="Network login" description="Credential management is restricted to network operators.">
              <p className="text-xs text-zinc-500">No network login is attached to this user yet.</p>
            </Card>
          ) : (
            <Card title="Create network login" description="Attach PPPoE or Hotspot credentials to this user.">
              <AccessAccountCreateForm
                fixedAccessType={sub.accessType === "hotspot" ? "hotspot" : "pppoe"}
                subscribers={accountOptions.subscribers.filter((item) => item.id === sub.id && item.accessType === sub.accessType)}
                routers={accountOptions.routers}
              />
            </Card>
          )}

          <SubscriberConnection subscriptionId={sub.id} />
        </div>
      ) : null}

      {activeTab === "edit" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Edit the details" description="Name, contact, site and username">
            <SubscriberEditForm
              subscriptionId={sub.id}
              accountNumber={sub.customer.accountNumber}
              customer={{
                firstName: sub.customer.firstName,
                lastName: sub.customer.lastName,
                fullName: sub.customer.fullName,
                phone: sub.customer.phone,
                email: sub.customer.email,
                location: sub.customer.location,
                latitude: sub.customer.latitude,
                longitude: sub.customer.longitude,
                kraPin: sub.customer.kraPin,
              }}
              subscription={{
                radiusUsername: sub.radiusUsername,
                authAuthority: sub.authAuthority,
                resolvedAuthAuthority: sub.radiusProvision?.resolvedAuthAuthority ?? null,
                accountingSource: sub.radiusProvision?.accountingSource ?? null,
                provisionState: sub.radiusProvision?.state ?? null,
                provisionAppliedAt: sub.radiusProvision?.appliedAt ?? null,
                siteId: sub.siteId,
                connectionType: sub.connectionType,
              }}
              sites={sites.map((s) => ({
                id: s.id,
                name: s.name,
                region: s.region,
              }))}
            />
          </Card>

          <Card title="Change plan" description="Prorated immediately or at period end">
            <p className="text-[13px] text-zinc-500">
              This account is on{" "}
              <span className="text-zinc-200">{sub.plan.name}</span> at{" "}
              <span className="tabular text-zinc-200">
                {sub.plan.priceMinor === 0n
                  ? "no charge"
                  : `${formatMoney(sub.plan.priceMinor)} / month`}
              </span>
              .
            </p>
            <div className="mt-3">
              <PlanDialog
                subscriptionId={sub.id}
                currentPlanId={sub.planId}
                plans={plans.map((p) => ({
                  id: p.id,
                  name: p.name,
                  priceMinor: p.priceMinor,
                }))}
              />
            </div>
          </Card>
        </div>
      ) : null}

      {activeTab === "overview" ? (
        <DangerZone
          subscriptionId={sub.id}
          accountNumber={sub.customer.accountNumber}
        />
      ) : null}
    </>
  );
}

/**
 * A label and a value.
 *
 * The old helper set the monospaced face on EVERY value, which is why the
 * subscriber's name, phone and email all read as terminal output. Mono is
 * now opt-in, and is used only where the value is an identifier.
 */
function Row({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: React.ReactNode;
  /** Mono is for identifiers — account numbers, PINs, coordinates. */
  mono?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="shrink-0 text-[13px] text-zinc-500">{label}</dt>
      <dd
        className={`truncate text-[13.5px] text-zinc-200 ${
          mono ? "font-mono text-[12.5px]" : ""
        }`}
      >
        {value}
      </dd>
    </div>
  );
}
