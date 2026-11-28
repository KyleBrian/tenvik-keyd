import { Card, PageHeader, Table } from "@/components/portal-ui";
import { withTenant } from "@/lib/db";
import { requirePortalSession } from "@/lib/portal/session";

export const dynamic = "force-dynamic";

/**
 * The subscriber's tickets.
 *
 * The point of this page is that a support request does not have to be a
 * phone call. A subscriber raises it here, at the moment they notice the
 * problem, and it arrives in the operator's queue with their account
 * number already on it.
 *
 * The customer sets the SUBJECT and the description. They do not set the
 * priority or the assignee — those are the operator's decisions, and a
 * customer who can mark their own ticket urgent has made the priority
 * meaningless.
 */
export default async function PortalTicketsPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string; reference?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;

  const tickets = await withTenant(session.tenantId, (tx) =>
    tx.ticket.findMany({
      where: { tenantId: session.tenantId, customerId: session.customerId },
      select: {
        id: true,
        reference: true,
        subject: true,
        description: true,
        status: true,
        priority: true,
        category: true,
        createdAt: true,
        resolvedAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  );

  return (
    <>
      <PageHeader
        title="Support"
        description="Raise a request and follow it here."
      />

      {params.error ? (
        <div className="mb-4 rounded-panel border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {params.error}
        </div>
      ) : null}

      {params.sent ? (
        <div className="mb-4 rounded-panel border border-viridian/30 bg-viridian-wash px-4 py-3 text-sm text-viridian-dark">
          Your request has been raised.
          {params.reference ? (
            <span className="block text-ink-muted">
              Reference <span className="font-mono">{params.reference}</span>{" "}
              — quote it if you call your provider.
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
        <Card title="Your requests">
          <Table
            headers={["Reference", "Subject", "Status", "Raised"]}
            empty="You have not raised any requests yet."
          >
            {tickets.map((ticket) => (
              <tr key={ticket.id}>
                <td className="px-3 py-2 font-mono text-xs text-ink">
                  {ticket.reference}
                </td>
                <td className="px-3 py-2 text-ink">{ticket.subject}</td>
                <td className="px-3 py-2 text-xs text-ink-muted">
                  {ticket.status.replace(/_/g, " ")}
                </td>
                <td className="px-3 py-2 text-xs text-ink0">
                  {ticket.createdAt.toISOString().slice(0, 10)}
                </td>
              </tr>
            ))}
          </Table>
        </Card>

        <Card title="Raise a request">
          <form action="/api/portal/tickets" method="post" className="space-y-4">
            <div>
              <label
                htmlFor="subject"
                className="block text-xs font-medium text-ink-muted"
              >
                What is the problem?
              </label>
              <input
                id="subject"
                name="subject"
                required
                minLength={3}
                maxLength={160}
                placeholder="No internet since this morning"
                className="mt-1.5 w-full rounded-panel border border-hair bg-paper px-3 py-2 text-sm text-ink focus-ring placeholder:text-ink-faint focus:border-viridian"
              />
            </div>

            <div>
              <label
                htmlFor="category"
                className="block text-xs font-medium text-ink-muted"
              >
                Type of request
              </label>
              <select
                id="category"
                name="category"
                defaultValue="general"
                className="mt-1.5 w-full rounded-panel border border-hair bg-paper px-3 py-2 text-sm text-ink focus-ring focus:border-viridian"
              >
                {[
                  { value: "general", label: "Something else" },
                  { value: "connectivity", label: "No connection" },
                  { value: "billing", label: "A bill or payment" },
                  { value: "speed", label: "The speed is wrong" },
                  { value: "equipment", label: "My router or CPE" },
                  { value: "move", label: "I am moving house" },
                ].map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="description"
                className="block text-xs font-medium text-ink-muted"
              >
                Anything that helps
              </label>
              <textarea
                id="description"
                name="description"
                rows={4}
                maxLength={4000}
                placeholder="The light on the router is red. It was working yesterday."
                className="mt-1.5 w-full rounded-panel border border-hair bg-paper px-3 py-2 text-sm text-ink focus-ring placeholder:text-ink-faint focus:border-viridian"
              />
            </div>

            <button
              type="submit"
              className="inline-flex items-center justify-center rounded-panel bg-viridian px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-viridian-dark"
            >
              Raise the request
            </button>

            <p className="text-xs leading-relaxed text-ink-faint">
              Your account number is added automatically, so nobody has to
              ask who you are.
            </p>
          </form>
        </Card>
      </div>
    </>
  );
}
