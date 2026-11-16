import Link from "next/link";
import { TenvikMark } from "@/components/site";

export const metadata = {
  title: "Reset your password — Tenvik",
  description: "Request a password reset link for your Tenvik operator account.",
};

/**
 * Forgot password.
 *
 * Deliberately says the same thing whether or not the account exists. The
 * response is fixed because a different answer for an unknown address is a
 * way to find out who works for which operator.
 */
export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  const params = await searchParams;

  return (
    <div className="flex min-h-screen flex-col bg-bone">
      <header className="border-b border-hair bg-paper">
        <div className="mx-auto flex h-16 max-w-site items-center justify-between px-gutter">
          <Link href="/" className="flex items-center gap-2.5">
            <TenvikMark className="ring-1 ring-white/20" />
            <span className="text-[15px] font-semibold tracking-tight text-ink">
              Tenvik
            </span>
          </Link>
          <Link
            href="/login"
            className="text-[14px] text-ink-muted transition-colors duration-150 hover:text-ink"
          >
            Back to sign in
          </Link>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-gutter py-section">
        <div className="w-full max-w-sm">
          <p className="eyebrow">Password reset</p>
          <h1 className="display mt-3 text-[34px] leading-[1.12] text-ink">
            Forgot your password?
          </h1>
          <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
            Enter your organisation and email. If the account exists, a reset
            link is on its way.
          </p>

          {params.sent === "1" && (
            <div className="mt-6 rounded-xl border border-viridian/30 bg-viridian-wash px-4 py-3.5">
              <p className="text-[14px] leading-relaxed text-ink">
                If that account exists, a reset link is on its way. It works
                once and expires in 30 minutes.
              </p>
              <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">
                Nothing arrived? Check spam, or mail{" "}
                <span className="font-mono text-[12.5px]">care@bknglabs.dev</span>{" "}
                or call <span className="font-mono text-[12.5px]">0758034649</span>.
              </p>
            </div>
          )}

          {params.error && (
            <p className="mt-6 rounded-xl border border-copper/30 bg-copper-wash px-4 py-3 text-[14px] text-ink">
              {params.error}
            </p>
          )}

          <form
            action="/api/auth/forgot-password"
            method="post"
            className="mt-8 space-y-5"
          >
            <label className="block">
              <span className="eyebrow block">Organisation</span>
              <input
                name="tenantSlug"
                required
                placeholder="your-organisation"
                className="mt-2.5 h-control w-full rounded-xl border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
              />
            </label>

            <label className="block">
              <span className="eyebrow block">Email</span>
              <input
                name="email"
                type="email"
                required
                autoComplete="email"
                className="mt-2.5 h-control w-full rounded-xl border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
                placeholder="operator@example.co.ke"
              />
            </label>

            <button
              type="submit"
              className="focus-ring w-full min-h-control rounded-xl bg-viridian px-4 text-sm font-medium text-white transition-colors duration-150 hover:bg-viridian-dark [@media(pointer:coarse)]:min-h-control-touch"
            >
              Send me a reset link
            </button>
          </form>

          <p className="mt-8 border-t border-hair pt-6 text-[13.5px] text-ink-faint">
            Subscriber?{" "}
            <Link href="/portal/login" className="text-ink-muted hover:underline">
              The customer portal
            </Link>{" "}
            does not use a password.
          </p>
        </div>
      </main>
    </div>
  );
}
