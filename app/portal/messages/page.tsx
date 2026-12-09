import { Card, PageHeader } from "@/components/portal-ui";
import { withTenant } from "@/lib/db";
import { requirePortalSession } from "@/lib/portal/session";

export const dynamic = "force-dynamic";

export default async function PortalMessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;

  const messages = await withTenant(session.tenantId, (tx) =>
    tx.portalMessage.findMany({
      where: { tenantId: session.tenantId, customerId: session.customerId },
      select: {
        id: true,
        sender: true,
        body: true,
        createdAt: true,
        readAt: true,
      },
      orderBy: { createdAt: "asc" },
      take: 200,
    }),
  );

  return (
    <>
      <PageHeader
        title="Messages"
        description="Send a message to your provider and read their replies."
      />

      {params.error ? (
        <div className="mb-4 rounded-panel border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {params.error}
        </div>
      ) : null}

      {params.sent ? (
        <div className="mb-4 rounded-panel border border-viridian/30 bg-viridian-wash px-4 py-3 text-sm text-viridian-dark">
          Message sent.
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <Card title="Conversation">
          {messages.length === 0 ? (
            <p className="py-8 text-center text-sm text-ink-muted">
              No messages yet. Send one below.
            </p>
          ) : (
            <div className="space-y-3 max-h-[500px] overflow-y-auto">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.sender === "customer" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[75%] rounded-panel px-3 py-2 text-sm ${
                      m.sender === "customer"
                        ? "bg-viridian text-white"
                        : "bg-bone text-ink border border-hair"
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{m.body}</p>
                    <p
                      className={`mt-1 text-[10px] ${
                        m.sender === "customer" ? "text-white/70" : "text-ink-faint"
                      }`}
                    >
                      {m.createdAt.toISOString().slice(0, 16).replace("T", " ")}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Send a message">
          <form action="/api/portal/messages" method="post" className="space-y-4">
            <div>
              <label
                htmlFor="body"
                className="block text-xs font-medium text-ink-muted"
              >
                Your message
              </label>
              <textarea
                id="body"
                name="body"
                required
                rows={4}
                maxLength={4000}
                placeholder="Type your message here..."
                className="mt-1.5 w-full rounded-panel border border-hair bg-paper px-3 py-2 text-sm text-ink focus-ring placeholder:text-ink-faint focus:border-viridian"
              />
            </div>

            <button
              type="submit"
              className="inline-flex items-center justify-center rounded-panel bg-viridian px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-viridian-dark"
            >
              Send
            </button>

            <p className="text-xs leading-relaxed text-ink-faint">
              Your provider will reply here. Check back for responses.
            </p>
          </form>
        </Card>
      </div>
    </>
  );
}