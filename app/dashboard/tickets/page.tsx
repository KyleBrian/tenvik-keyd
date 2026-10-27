import { requireStaff } from "@/lib/auth";
import { listTickets } from "@/lib/data";
import { Card, Table, Badge, PageHeader, EmptyState } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function TicketsPage() {
  const session = await requireStaff("/dashboard/tickets");
  const tickets = await listTickets(session);

  return (
    <>
      <PageHeader
        title="Tickets"
        description="Subscriber issues and their resolution state"
      />

      <Card>
        {tickets.length === 0 ? (
          <EmptyState message="No tickets open. Good." />
        ) : (
          <Table headers={["Ref", "Subject", "Customer", "Priority", "Status", "Raised"]}>
            {tickets.map((t) => (
              <tr key={t.id}>
                <td className="px-3 py-2 font-mono text-zinc-300">{t.reference}</td>
                <td className="px-3 py-2 text-zinc-200">{t.subject}</td>
                <td className="px-3 py-2 text-zinc-400">
                  {t.customer?.fullName ?? "—"}
                </td>
                <td className="px-3 py-2">
                  <Badge value={t.priority === "high" || t.priority === "urgent" ? "overdue" : "pending"}>
                    {t.priority}
                  </Badge>
                </td>
                <td className="px-3 py-2">
                  <Badge value={t.status === "resolved" ? "resolved" : "open"} />
                </td>
                <td className="px-3 py-2 font-mono text-zinc-500">
                  {t.createdAt.toISOString().slice(0, 10)}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
