import type { Metadata } from "next";
import { SignInWidget } from "@/components/clerk-widgets";
import { OperatorSignIn } from "@/components/operator-signin";
import { SiteShell } from "@/components/site";
import { clerkEnabled } from "@/lib/clerk-config";

export const metadata: Metadata = {
  title: "Operator sign in — Tenvik",
  description: "Sign in to the Tenvik operator console.",
};

/**
 * Operator sign-in.
 *
 * TWO SIGN-INS, AND BOTH ARE REAL
 *
 * Clerk is the website's account layer. The platform's own email and
 * password is the console's. A person who registered through the
 * signup form has the second one and possibly not the first, so the
 * platform's form is always offered — underneath Clerk when Clerk is
 * configured, and on its own when it is not.
 *
 * The old fallback for "Clerk is not configured" was a link to this
 * page. A sign-in page that links to itself is a sign-in page with no
 * way in, and that was the state of the product for a deployment
 * without Clerk keys.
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
  const enabled = clerkEnabled();
  const params = await searchParams;

  return (
    <SiteShell>
      <main className="mx-auto flex min-h-[calc(100vh-5rem)] w-full max-w-5xl items-center justify-center px-gutter py-section">
        <section className="w-full max-w-xl">
          <p className="eyebrow">Operator console</p>
          <h1 className="display mt-3 text-[40px] leading-[1.08] text-ink">
            Sign in to Tenvik.
          </h1>
          <p className="mt-4 max-w-md text-[16px] leading-relaxed text-ink-muted">
            Use your Tenvik account to manage subscribers, billing and network
            operations. New operators finish their organisation setup after
            signing in.
          </p>

          <div className="mt-8 rounded-2xl border border-hair bg-paper p-5 shadow-card sm:p-7">
            {enabled ? (
              <>
                <SignInWidget
                  enabled={enabled}
                  redirectUrl={params.next ?? "/operator/onboarding"}
                />
                <div className="mt-6 border-t border-hair pt-6">
                  <OperatorSignIn
                    clerkAvailable
                    next={params.next}
                    error={params.error}
                  />
                </div>
              </>
            ) : (
              <OperatorSignIn
                clerkAvailable={false}
                next={params.next}
                error={params.error}
              />
            )}
          </div>

          <p className="mt-5 text-center text-[13px] text-ink-faint">
            Subscriber? Use the customer portal sign-in instead.
          </p>
        </section>
      </main>
    </SiteShell>
  );
}
