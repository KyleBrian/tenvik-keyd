import { requireStaff } from "@/lib/auth";
import { listTickets } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { PageHeader, Card } from "@/components/ui";
import { TicketQueue } from "@/components/ticket-queue";

export const dynamic = "force-dynamic";

export default async function TicketsPage() {
  const session = await requireStaff("/dashboard/tickets");
  const [tickets, agents] = await Promise.all([
    listTickets(session),
    withTenant(session.tenantId, (tx) =>
      tx.staffUser.findMany({
        where: { tenantId: session.tenantId, status: "active" },
        orderBy: { fullName: "asc" },
        select: { id: true, fullName: true, email: true },
      }),
    ),
  ]);

  return (
    <>
      <PageHeader
        title="Tickets"
        description="Triage subscriber issues, assign an agent and track resolution"
      />
      <Card>
        <TicketQueue
          tickets={tickets.map((ticket) => ({
            id: ticket.id,
            reference: ticket.reference,
            subject: ticket.subject,
            description: ticket.description,
            customerName: ticket.customer?.fullName ?? null,
            priority: ticket.priority,
            status: ticket.status,
            assignedToId: ticket.assignedToId,
            createdAt: ticket.createdAt.toISOString(),
          }))}
          agents={agents}
        />
      </Card>
    </>
  );
}
