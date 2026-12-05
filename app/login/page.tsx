import type { Metadata } from "next";
import { OperatorSignIn } from "@/components/operator-signin";
import { SiteShell } from "@/components/site";
import { safeReturnTo } from "@/lib/return-to";

export const metadata: Metadata = {
  title: "Operator sign in — Tenvik",
  description: "Sign in to the Tenvik operator console.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string; signed_out?: string }>;
}) {
  const params = await searchParams;
  const next = safeReturnTo(params.next);
  const signedOut = params.signed_out === "1";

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
            operations. One account across every organisation you operate.
          </p>

          {signedOut ? (
            <p
              role="status"
              className="mt-6 rounded-xl border border-site-hair bg-site-panel px-4 py-3 text-[14px] text-site-ink"
            >
              You have been signed out of Tenvik.
            </p>
          ) : null}

          <div className="mt-8 rounded-2xl border border-site-hair bg-site-panel p-5 shadow-site sm:p-7">
            <OperatorSignIn
              error={params.error}
              next={next}
              selectAccount={signedOut}
            />
          </div>

          <p className="mt-5 text-center text-[13px] text-site-faint">
            Subscriber? Use the customer portal sign-in instead.
          </p>
        </section>
      </main>
    </SiteShell>
  );
}
