import type { Metadata } from "next";
import { SignInWidget } from "@/components/clerk-widgets";
import { SiteShell } from "@/components/site";
import { clerkEnabled } from "@/lib/clerk-config";

export const metadata: Metadata = {
  title: "Operator sign in — Tenvik",
  description: "Sign in to the Tenvik operator console.",
};

export default function LoginPage() {
  const enabled = clerkEnabled();

  return (
    <SiteShell>
      <main className="mx-auto flex min-h-[calc(100vh-5rem)] w-full max-w-5xl items-center justify-center px-6 py-16">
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
            <SignInWidget enabled={enabled} redirectUrl="/operator/onboarding" />
          </div>
          <p className="mt-5 text-center text-[13px] text-ink-faint">
            Subscriber? Use the customer portal sign-in instead.
          </p>
        </section>
      </main>
    </SiteShell>
  );
}
