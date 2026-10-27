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
  { href: "/portal/plan", label: "Plan" },
  { href: "/portal/pay", label: "Pay" },
];

export default async function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getPortalSession();

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="border-b border-zinc-800 bg-zinc-900/40">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <Link href="/portal" className="text-sm font-semibold tracking-tight">
            Customer portal
          </Link>

          {session ? (
            <div className="flex items-center gap-4">
              <span className="text-xs text-zinc-500">
                {session.fullName} &middot; {session.accountNumber}
              </span>
              <form action="/api/portal/logout" method="post">
                <button
                  type="submit"
                  className="rounded-lg border border-zinc-800 px-2.5 py-1 text-xs text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-100"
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
                    className="inline-block rounded-lg px-3 py-1.5 text-sm text-zinc-400 transition-colors hover:bg-zinc-800/60 hover:text-zinc-100"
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
        <p className="text-[11px] text-zinc-600">
          This portal shows your own account only. Need help? Contact your
          provider.
        </p>
      </footer>
    </div>
  );
}
