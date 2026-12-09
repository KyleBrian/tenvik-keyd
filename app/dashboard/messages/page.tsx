import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { PageHeader, Card } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function MessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  const session = await requireStaff("/dashboard/messages");
  const params = await searchParams;

  const threads = await withTenant(session.tenantId, async (tx) => {
    const messages = await tx.portalMessage.findMany({
      where: { tenantId: session.tenantId },
      select: {
        id: true,
        customerId: true,
        sender: true,
        body: true,
        createdAt: true,
        readAt: true,
        customer: {
          select: {
            id: true,
            fullName: true,
            accountNumber: true,
          },
        },
      },
      orderBy: { createdAt: "asc" },
      take: 1000,
    });

    const byCustomer = new Map<string, typeof messages>();
    for (const m of messages) {
      if (!byCustomer.has(m.customerId)) {
        byCustomer.set(m.customerId, []);
      }
      byCustomer.get(m.customerId)!.push(m);
    }

    return Array.from(byCustomer.entries()).map(([customerId, msgs]) => ({
      customerId,
      customerName: msgs[0].customer?.fullName ?? "Unknown",
      accountNumber: msgs[0].customer?.accountNumber ?? "",
      messages: msgs,
      unread: msgs.filter((m) => m.sender === "customer" && !m.readAt).length,
    }));
  });

  // Mark customer messages as read by operator.
  await withTenant(session.tenantId, (tx) =>
    tx.portalMessage.updateMany({
      where: {
        tenantId: session.tenantId,
        sender: "customer",
        readAt: null,
      },
      data: { readAt: new Date() },
    }),
  );

  return (
    <>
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
    </>
  );
}