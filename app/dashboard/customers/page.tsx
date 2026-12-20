import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { can } from "@/lib/routes";
import { formatMoney } from "@/lib/analytics";
import { getCrmCustomerFacts, listCrmCustomers } from "@/lib/crm-timeline";
import {
  Card,
  Badge,
  PageHeader,
  EmptyState,
  StatStrip,
  SectionHeading,
} from "@/components/ui";
import { PanelProblem } from "@/components/panel-status";
import { loadTogether } from "@/lib/safe-load";
import { CrmNoteForm } from "@/components/crm-note-form";
import { CrmTimeline } from "@/components/crm-timeline";

export const dynamic = "force-dynamic";

/**
 * The customer timeline.
 *
 * One customer, and everything that has happened to them, in one list.
 *
 * The list on the left is the picker. It is a database search rather than a
 * filter over a loaded table, because an operator looking for a customer
 * knows one of four things about them — the name, the account number on the
 * bill, the phone number, or the email — and the search has to answer on
 * all four.
 */
export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; customer?: string }>;
}) {
  const { q, customer: selectedId } = await searchParams;
  const session = await requireStaff("/dashboard/customers");

  const loaded = await loadTogether([
    listCrmCustomers(session, q ?? null),
    selectedId ? getCrmCustomerFacts(session, selectedId) : Promise.resolve(null),
  ] as const);

  const header = (
    <PageHeader
      title="Customers"
          />
  );

  if (!loaded.ok) {
    return (
      <>
        {header}
        <PanelProblem label="Customers" />
      </>
    );
  }

  const [customers, facts] = loaded.value;

  // Whether the note form is offered at all.
  //
  // An accountant may read a customer's whole history — it is half billing
  // and half service — but writing to a customer's record is a
  // subscriber-management act. So the button is only offered to the people
  // who may actually save one, rather than offered to everybody and
  // refused when they press it.
  const mayWriteNote = can(session.role, "manageSubscribers");

  return (
    <>
      {header}

      <div className="grid gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
        {/* THE PICKER. */}
        <Card title="Pick a customer" description={`${customers.length} shown`}>
          <form method="get" className="flex gap-2">
            <input
              name="q"
              defaultValue={q ?? ""}
              placeholder="Name, account, phone or email"
              className="w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus-ring-console focus:border-emerald-500/60"
            />
            <button className="rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm font-medium text-zinc-200 hover:border-zinc-700">
              Find
            </button>
          </form>

          {q ? (
            <Link
              href="/dashboard/customers"
              className="mt-2 inline-block text-[12px] text-zinc-500 hover:text-emerald-400"
            >
              Clear the search
            </Link>
          ) : null}

          {customers.length === 0 ? (
            <EmptyState
              message={
                q
                  ? "No customer matches that search."
                  : "No customers on this platform yet."
              }
            />
          ) : (
            <ul className="mt-3 max-h-[32rem] space-y-1 overflow-y-auto">
              {customers.map((customer) => {
                const active = customer.id === selectedId;

                return (
                  <li key={customer.id}>
                    <Link
                      href={`/dashboard/customers?customer=${customer.id}${
                        q ? `&q=${encodeURIComponent(q)}` : ""
                      }`}
                      className={`block rounded-panel px-3 py-2 transition-colors ${
                        active
                          ? "bg-emerald-500/10 ring-1 ring-emerald-500/30"
                          : "hover:bg-zinc-800/50"
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-[13px] font-medium text-zinc-100">
                          {customer.fullName}
                        </span>
                        <span className="shrink-0 font-mono text-[11.5px] text-zinc-500">
                          {customer.accountNumber}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-2">
                        <span className="truncate text-[12px] text-zinc-500">
                          {customer.phone ?? "no phone on file"}
                        </span>
                        {customer.subscriptions > 0 ? (
                          <Badge value="active">
                            {customer.subscriptions}{" "}
                            {customer.subscriptions === 1 ? "service" : "services"}
                          </Badge>
                        ) : (
                          <Badge value="unused">no service</Badge>
                        )}
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {/* THE TIMELINE. */}
        {facts ? (
          <div className="flex min-w-0 flex-col gap-4">
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <SectionHeading>{facts.customer.fullName}</SectionHeading>
                  <p className="mt-1 font-mono text-[12.5px] text-zinc-500">
                    {facts.customer.accountNumber}
                  </p>
                </div>
                <Badge value={facts.customer.status}>
                  {facts.customer.status}
                </Badge>
              </div>

              <dl className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                <Fact label="Phone" value={facts.customer.phone ?? "Not on file"} />
                <Fact label="Email" value={facts.customer.email ?? "Not on file"} />
                <Fact label="Location" value={facts.customer.location ?? "Not on file"} />
                <Fact
                  label="Customer since"
                  value={facts.customer.createdAt.toISOString().slice(0, 10)}
                />
              </dl>
            </Card>

            <StatStrip
              stats={[
                {
                  label: "Services",
                  value: `${facts.stats.activeSubscriptions}/${facts.stats.subscriptions}`,
                  hint: "active of all",
                },
                {
                  label: "Paid",
                  value: formatMoney(facts.stats.paidMinor),
                  tone: "good",
                  hint: "settled payments",
                },
                {
                  label: "Outstanding",
                  value: formatMoney(facts.stats.outstandingMinor),
                  tone:
                    facts.stats.outstandingMinor > 0n ? "warn" : "good",
                  hint: "on unpaid invoices",
                },
                {
                  label: "Sessions",
                  value: facts.stats.sessions,
                  hint: facts.stats.lastSessionAt
                    ? `last on ${facts.stats.lastSessionAt.toISOString().slice(0, 10)}`
                    : "never connected",
                },
              ]}
            />

            <Card
              title="Timeline"
              description={`${facts.events.length} events, newest first`}
              action={
                <Link
                  href="/dashboard/subscribers"
                  className="text-[12.5px] text-zinc-500 hover:text-emerald-400"
                >
                  All subscribers
                </Link>
              }
            >
              {facts.events.length === 0 ? (
                <EmptyState message="Nothing has happened on this account yet." />
              ) : (
                <CrmTimeline events={facts.events} />
              )}

              <div className="mt-5 border-t border-zinc-800 pt-1">
                {mayWriteNote ? (
                  <CrmNoteForm customerId={facts.customer.id} />
                ) : (
                  <p className="mt-4 text-[12.5px] leading-relaxed text-zinc-500">
                    Reading a customer&apos;s history is open to everyone on
                    the billing side. Writing a note against their record is
                    a subscriber-management act, so it is offered to the
                    people who manage subscribers.
                  </p>
                )}
              </div>
            </Card>
          </div>
        ) : (
          <Card>
            <EmptyState
              message="Pick a customer on the left to read their history."
              action={
                <Link
                  href="/dashboard/subscribers"
                  className="rounded-panel border border-zinc-800 px-3.5 py-2 text-sm font-medium text-zinc-200 hover:border-zinc-700"
                >
                  Open the subscriber list
                </Link>
              }
            />
          </Card>
        )}
      </div>
    </>
  );
}

/** One line of the customer card. */
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] text-zinc-500">{label}</dt>
      <dd className="mt-0.5 truncate text-[13px] text-zinc-200">{value}</dd>
    </div>
  );
}
