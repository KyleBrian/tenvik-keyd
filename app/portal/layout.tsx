import Link from "next/link";
import { getPortalSession } from "@/lib/portal/session";

/**
 * The customer portal shell.
 *
 * A different shell from the staff console on purpose. The staff layout
 * shows operator-wide navigation and every operator's numbers; the portal
 * shows one customer's own data and nothing else. Sharing the shell would
 * be sharing the mental model, and the portal's is a bill, not an
 * operator.
 *
 * The sign-out link is a form, not a link, so it cannot be triggered by a
 * prefetch or a crawler following an href.
 */

const NAV = [
  { href: "/portal", label: "Overview" },
  { href: "/portal/invoices", label: "Invoices" },
  { href: "/portal/usage", label: "Usage" },
  { href: "/portal/vouchers", label: "Vouchers" },
  { href: "/portal/plan", label: "Plan" },
  { href: "/portal/pay", label: "Pay" },
  { href: "/portal/topup", label: "Top up" },
  { href: "/portal/tickets", label: "Support" },
];

export default async function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getPortalSession();

  return (
    <div className="min-h-screen bg-bone text-ink">
      <header className="border-b border-hair bg-paper">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-4">
            <Link
              href="/portal"
              className="text-sm font-semibold tracking-tight"
            >
              Customer portal
            </Link>

            {/* The way back out.
                A customer who has come to pay a bill is in the middle of
                something, and a portal with no exit is a trap. The link
                goes to the public site, not to the operator console —
                this is a customer, and the console is not theirs. */}
            <Link
              href="/"
              className="text-[13px] text-ink-muted transition-colors duration-150 hover:text-ink"
            >
              Back to the site
            </Link>
          </div>

          {session ? (
            <div className="flex items-center gap-4">
              <span className="text-xs text-ink0">
                {session.fullName} &middot; {session.accountNumber}
              </span>
              <form action="/api/portal/logout" method="post">
                <button
                  type="submit"
                  className="rounded-panel border border-hair px-2.5 py-1 text-xs text-ink-muted transition-colors hover:border-hair hover:text-ink"
                >
                  Sign out
                </button>
              </form>
            </div>
          ) : null}
        </div>

        {session ? (
          <nav className="mx-auto max-w-5xl px-4">
            <ul className="flex gap-1 overflow-x-auto pb-2">
              {NAV.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="inline-block rounded-panel px-3 py-1.5 text-sm text-ink-muted transition-colors hover:bg-bone hover:text-ink"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>

      <footer className="mx-auto max-w-5xl px-4 pb-10 pt-4">
        <p className="text-[11px] text-ink-faint">
          This portal shows your own account only. Need help? Contact your
          provider.
        </p>
      </footer>
    </div>
  );
}
