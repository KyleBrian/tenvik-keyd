import Link from "next/link";

/**
 * The account controls in the site header.
 *
 * There is ONE account layer, and it is the platform's own.
 *
 * The operator signs in at /login with the email address and the one
 * password on their identity. The subscriber signs in at /portal/login
 * with an SMS PIN, which is a different thing entirely — the portal is
 * the customer's own account, not an operator's.
 *
 * There is no third set of credentials, and no third party holding
 * them.
 *
 * WHY IT DOES NOT SHOW THE ACCOUNT OF A SIGNED-IN PERSON
 *
 * Because reading the session would make every marketing page
 * server-rendered on every request. The header is static content and
 * the account state in it is a convenience.
 *
 * A signed-in person reaches their account from the console switcher,
 * which links to /organisations — the platform home, where every
 * organisation they belong to is listed.
 */
export function SiteAuth() {
  return (
    <div className="flex items-center gap-1.5">
      <Link
        href="/login"
        className="rounded-lg px-3 py-1.5 text-sm text-site-muted transition-colors duration-150 hover:bg-white/[0.04] hover:text-site-ink"
      >
        Sign in
      </Link>
      <Link
        href="/sign-up"
        className="rounded-xl bg-site-accent px-4 py-2 text-sm font-medium text-site-ground transition-colors duration-150 hover:bg-[#5BEBB8]"
      >
        Get started
      </Link>
    </div>
  );
}
