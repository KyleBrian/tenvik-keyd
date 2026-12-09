import Link from "next/link";
import { getPortalSession } from "@/lib/portal/session";
import { withTenant } from "@/lib/db";

const NAV = [
  { href: "/portal", label: "Overview" },
  { href: "/portal/invoices", label: "Invoices" },
  { href: "/portal/usage", label: "Usage" },
  { href: "/portal/vouchers", label: "Vouchers" },
  { href: "/portal/plan", label: "My plan" },
  { href: "/portal/pay", label: "Payments" },
  { href: "/portal/topup", label: "Top up" },
  { href: "/portal/tickets", label: "Support" },
  { href: "/portal/messages", label: "Messages" },
];

export default async function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getPortalSession();

  let unreadMessages = 0;
  if (session) {
    unreadMessages = await withTenant(session.tenantId, (tx) =>
      tx.portalMessage.count({
        where: {
          tenantId: session.tenantId,
          customerId: session.customerId,
          sender: "operator",
          readAt: null,
        },
      }),
    );
  }

  return (
    <div className="min-h-screen bg-bone text-ink">
      <header className="sticky top-0 z-30 border-b border-hair bg-paper/95 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link href="/portal" className="group flex min-w-0 items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-viridian text-white shadow-sm">
              <svg viewBox="0 0 28 28" width="24" height="24" fill="none" aria-hidden>
                <path d="M4 21V7h4.3l5.7 8 5.7-8H24v14h-4v-8l-6 8-6-8v8H4Z" fill="currentColor" />
              </svg>
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-semibold tracking-tight text-ink">My connection</span>
              <span className="mt-0.5 block text-[10px] font-medium uppercase tracking-[.16em] text-ink-faint">Customer account</span>
            </span>
          </Link>

          <div className="flex shrink-0 items-center gap-2 sm:gap-4">
            {session ? (
              <>
                <div className="hidden text-right sm:block">
                  <div className="max-w-[190px] truncate text-xs font-semibold text-ink">{session.fullName}</div>
                  <div className="mt-0.5 font-mono text-[10px] text-ink-faint">{session.accountNumber}</div>
                </div>
                <span className="grid h-9 w-9 place-items-center rounded-full border border-viridian/20 bg-viridian/10 text-xs font-semibold text-viridian">
                  {session.fullName.trim().charAt(0).toUpperCase() || "C"}
                </span>
                <form action="/api/portal/logout" method="post">
                  <button
                    type="submit"
                    className="rounded-lg border border-hair px-3 py-2 text-xs font-medium text-ink-muted transition hover:border-ink/20 hover:text-ink"
                  >
                    Sign out
                  </button>
                </form>
              </>
            ) : (
              <Link href="/" className="text-xs font-medium text-ink-muted transition hover:text-ink">
                Back to site
              </Link>
            )}
          </div>
        </div>

        {session ? (
          <nav aria-label="Customer account" className="border-t border-hair/70">
            <ul className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-3 py-2 sm:px-5">
              {NAV.map((item) => (
                <li key={item.href} className="shrink-0">
                  <Link
                    href={item.href}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-[12px] font-medium text-ink-muted transition hover:bg-bone hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-viridian"
                  >
                    {item.label}
                    {item.href === "/portal/messages" && unreadMessages > 0 ? (
                      <span className="rounded-full bg-viridian px-1.5 py-0.5 text-[9px] font-medium text-white">
                        {unreadMessages}
                      </span>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </header>

      <main className="mx-auto min-h-[calc(100vh-150px)] max-w-6xl px-4 py-7 sm:px-6 sm:py-10">
        {children}
      </main>

      <footer className="border-t border-hair/70 bg-paper/70">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-5 sm:px-6">
          <p className="text-[11px] text-ink-faint">
            Your account is private to you. Your provider can help if anything looks wrong.
          </p>
          <Link href="/" className="text-[11px] font-medium text-ink-muted transition hover:text-ink">
            Provider website
          </Link>
        </div>
      </footer>
    </div>
  );
}
