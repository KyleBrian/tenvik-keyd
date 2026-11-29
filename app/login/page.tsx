import type { Metadata } from "next";
import { OperatorSignIn } from "@/components/operator-signin";
import { SiteShell } from "@/components/site";

export const metadata: Metadata = {
  title: "Operator sign in — Tenvik",
  description: "Sign in to the Tenvik operator console.",
};

/**
 * Operator sign-in.
 *
 * ONE SIGN-IN, ONE CREDENTIAL
 *
 * There is one account layer and it is the platform's own: an email
 * address and one password, stored once on the identity. The console,
 * the organisation home and the account settings all use it, and the
 * password is the same in every organisation a person belongs to.
 *
 * WHY THE ERROR COMES BACK HERE
 *
 * The login endpoint redirects rather than answering with a status
 * code, because it is a form post from a browser. A wrong password
 * therefore comes back as /login?error=..., and the form shows it. The
 * message is deliberately the same for "no such account" and "wrong
 * password", so the form does not tell an attacker which accounts
 * exist.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const params = await searchParams;

  return (
    <SiteShell>
      <main className="mx-auto flex min-h-[calc(100vh-5rem)] w-full max-w-5xl items-center justify-center px-gutter py-section">
        <section className="w-full max-w-xl">
          <p className="site-label">Operator console</p>
          <h1 className="display mt-3 text-[40px] leading-[1.08] text-site-ink">
            Sign in to Tenvik.
          </h1>
          <p className="mt-4 max-w-md text-[16px] leading-relaxed text-site-muted">
            Use your Tenvik account to manage subscribers, billing and network
            operations. One account, one password, every organisation you
            operate.
          </p>

          <div className="mt-8 rounded-2xl border border-site-hair bg-site-panel p-5 shadow-site sm:p-7">
            <OperatorSignIn next={params.next} error={params.error} />
          </div>

          <p className="mt-5 text-center text-[13px] text-site-faint">
            Subscriber? Use the customer portal sign-in instead.
          </p>
        </section>
      </main>
    </SiteShell>
  );
}
