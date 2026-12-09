import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { PageHeader, Card } from "@/components/ui";
import { Prisma } from "@prisma/client";
import Link from "next/link";
import { MessagePoll } from "@/components/message-poll";
import { ClearStatusParams } from "@/components/clear-status-params";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

interface ThreadSummary {
  customerId: string;
  lastAt: Date;
  unreadCount: number;
}

export default async function MessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string; page?: string }>;
}) {
  const session = await requireStaff("/dashboard/messages");
  const params = await searchParams;

  const page = Math.max(1, Number(params.page) || 1);
  const skip = (page - 1) * PAGE_SIZE;

  const { threads, total } = await withTenant(session.tenantId, async (tx) => {
    // Get distinct customers with their latest message time and unread count.
    // This avoids loading all messages into memory.
    const summaries = await tx.$queryRaw<ThreadSummary[]>(Prisma.sql`
      WITH latest AS (
        SELECT
          customer_id,
          MAX(created_at) AS last_at,
          COUNT(*) FILTER (WHERE sender = 'customer' AND read_at IS NULL) AS unread_count
        FROM portal_messages
        WHERE tenant_id = ${session.tenantId}::uuid
        GROUP BY customer_id
      )
      SELECT customer_id AS "customerId", last_at AS "lastAt", unread_count AS "unreadCount"
      FROM latest
      ORDER BY last_at DESC
      LIMIT ${PAGE_SIZE} OFFSET ${skip}
    `);

    const countResult = await tx.$queryRaw<[{ count: bigint }]>(Prisma.sql`
      SELECT COUNT(DISTINCT customer_id) AS count
      FROM portal_messages
      WHERE tenant_id = ${session.tenantId}::uuid
    `);
    const total = Number(countResult[0].count);

    if (summaries.length === 0) {
      return { threads: [], total };
    }

    const customerIds = summaries.map((s) => s.customerId);

    // Fetch customer details.
    const customers = await tx.customer.findMany({
      where: { tenantId: session.tenantId, id: { in: customerIds } },
      select: { id: true, fullName: true, accountNumber: true },
    });
    const customerMap = new Map(customers.map((c) => [c.id, c]));

    // Fetch up to 50 most recent messages per customer thread.
    const messages = await tx.$queryRaw<
      Array<{
        id: string;
        customerId: string;
        sender: string;
        body: string;
        createdAt: Date;
        readAt: Date | null;
      }>
    >(Prisma.sql`
      SELECT id, customer_id AS "customerId", sender, body, created_at AS "createdAt", read_at AS "readAt"
      FROM (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY created_at DESC) AS rn
        FROM portal_messages
        WHERE tenant_id = ${session.tenantId}::uuid
          AND customer_id = ANY(${customerIds}::uuid[])
      ) ranked
      WHERE rn <= 50
      ORDER BY created_at ASC
    `);

    const messagesByCustomer = new Map<string, typeof messages>();
    for (const m of messages) {
      if (!messagesByCustomer.has(m.customerId)) {
        messagesByCustomer.set(m.customerId, []);
      }
      messagesByCustomer.get(m.customerId)!.push(m);
    }

    const threads = summaries.map((s) => {
      const customer = customerMap.get(s.customerId);
      return {
        customerId: s.customerId,
        customerName: customer?.fullName ?? "Unknown",
        accountNumber: customer?.accountNumber ?? "",
        messages: messagesByCustomer.get(s.customerId) ?? [],
        unread: Number(s.unreadCount),
      };
    });

    return { threads, total };
  });

  // Mark only displayed thread messages as read by operator.
  const displayedCustomerIds = threads.map((t) => t.customerId);
  if (displayedCustomerIds.length > 0) {
    await withTenant(session.tenantId, (tx) =>
      tx.portalMessage.updateMany({
        where: {
          tenantId: session.tenantId,
          customerId: { in: displayedCustomerIds },
          sender: "customer",
          readAt: null,
        },
        data: { readAt: new Date() },
      }),
    );
  }

  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <>
      <MessagePoll />
      <ClearStatusParams />
      <PageHeader
        title="Messages"
        description="Customer message threads. Reply to a customer below."
      />

      {params.error ? (
        <div className="mb-4 rounded-panel border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {params.error}
        </div>
      ) : null}

      {params.sent ? (
        <div className="mb-4 rounded-panel border border-viridian/30 bg-viridian-wash px-4 py-3 text-sm text-viridian-dark">
          Reply sent.
        </div>
      ) : null}

      <div className="grid gap-4">
        {threads.length === 0 ? (
          <Card>
            <p className="py-8 text-center text-sm text-ink-muted">
              No messages yet.
            </p>
          </Card>
        ) : (
          threads.map((thread) => (
            <Card key={thread.customerId}>
              <div className="flex items-center gap-2 mb-3">
                <span className="text-sm font-medium text-ink">
                  {thread.customerName}
                </span>
                <span className="font-mono text-xs text-ink-faint">
                  {thread.accountNumber}
                </span>
                {thread.unread > 0 ? (
                  <span className="rounded-full bg-viridian px-2 py-0.5 text-[10px] font-medium text-white">
                    {thread.unread} new
                  </span>
                ) : null}
              </div>

              <div className="space-y-2 max-h-[400px] overflow-y-auto mb-3">
                {thread.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex ${m.sender === "operator" ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`max-w-[75%] rounded-panel px-3 py-2 text-sm ${
                        m.sender === "operator"
                          ? "bg-viridian text-white"
                          : "bg-bone text-ink border border-hair"
                      }`}
                    >
                      <p className="whitespace-pre-wrap">{m.body}</p>
                      <p
                        className={`mt-1 text-[10px] ${
                          m.sender === "operator" ? "text-white/70" : "text-ink-faint"
                        }`}
                      >
                        {m.sender === "operator" ? "You" : thread.customerName} ·{" "}
                        {m.createdAt.toISOString().slice(0, 16).replace("T", " ")}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              <form action="/api/dashboard/messages" method="post" className="flex gap-2">
                <input type="hidden" name="customerId" value={thread.customerId} />
                <textarea
                  name="body"
                  required
                  rows={2}
                  maxLength={4000}
                  placeholder="Type your reply..."
                  className="flex-1 rounded-panel border border-hair bg-paper px-3 py-2 text-sm text-ink focus-ring placeholder:text-ink-faint focus:border-viridian"
                />
                <button
                  type="submit"
                  className="self-end rounded-panel bg-viridian px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-viridian-dark"
                >
                  Reply
                </button>
              </form>
            </Card>
          ))
        )}
      </div>

      {totalPages > 1 ? (
        <div className="mt-4 flex items-center justify-between text-xs text-ink-muted">
          <span>
            Page {page} of {totalPages} ({total} threads)
          </span>
          <div className="flex gap-2">
            {page > 1 ? (
              <Link
                href={`/dashboard/messages?page=${page - 1}`}
                className="text-viridian hover:underline"
              >
                Previous
              </Link>
            ) : null}
            {page < totalPages ? (
              <Link
                href={`/dashboard/messages?page=${page + 1}`}
                className="text-viridian hover:underline"
              >
                Next
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}