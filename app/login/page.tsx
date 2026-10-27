import { redirect } from "next/navigation";
import Link from "next/link";
import { getSession } from "@/lib/auth";
import { TenvikMark } from "@/components/site";

export const metadata = {
  title: "Sign in — Tenvik",
  description: "Sign in to the Tenvik operator console.",
};

/**
 * Operator sign-in.
 *
 * The console is a dark tool, but the door to it is a marketing surface, so
 * it is light and it looks like the website. The console itself keeps its
 * own dark palette — see the tenvik-brand skill.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const { next, error } = await searchParams;
  const session = await getSession();
  if (session) redirect(next ?? "/dashboard");

  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_1.1fr]">
      {/* The pitch. */}
      <div className="hidden flex-col justify-between gap-10 overflow-y-auto bg-ink p-12 lg:flex">
        <Link href="/" className="flex items-center gap-2.5 text-white">
          <TenvikMark className="ring-1 ring-white/20" />
          <span className="text-[15px] font-semibold tracking-tight">
            Tenvik
          </span>
        </Link>
        <div className="max-w-md">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-white/40">
            Operator console
          </p>
          <h1 className="display mt-4 text-[40px] leading-[1.1] text-white">
            Everything you do before lunch, on one screen.
          </h1>
          <p className="mt-5 text-[16px] leading-relaxed text-white/60">
            Subscribers, plans, invoices, payments, network and reports — with
            the ledger balanced underneath all of it.
          </p>
        </div>
        <p className="text-[13px] text-white/30">
          Nairobi, Kenya. Built for operators who intend to be paid.
        </p>
      </div>

      {/* The form. */}
      <div className="flex items-center justify-center bg-bone px-6 py-16">
        <div className="w-full max-w-sm">
          <Link href="/" className="mb-10 flex items-center gap-2.5 lg:hidden">
            <TenvikMark className="ring-1 ring-white/20" />
            <span className="text-[15px] font-semibold tracking-tight text-ink">
              Tenvik
            </span>
          </Link>

          <h2 className="display text-[32px] leading-tight text-ink">
            Sign in
          </h2>
          <p className="mt-2 text-[15px] text-ink-muted">
            Welcome back. Enter your operator details.
          </p>

          {error && (
            <div className="mt-6 rounded-xl border border-copper/30 bg-copper-wash px-4 py-3 text-[14px] text-ink">
              {error}
            </div>
          )}

          <form
            method="post"
            action="/api/auth/login"
            className="mt-8 space-y-5"
          >
            <input type="hidden" name="next" value={next ?? "/dashboard"} />

            <label className="block">
              <span className="eyebrow block">Email</span>
              <input
                name="email"
                type="email"
                required
                autoComplete="username"
                className="mt-2.5 w-full rounded-xl border border-hair bg-paper px-4 py-3 text-[15px] text-ink outline-none transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
                placeholder="operator@example.co.ke"
              />
            </label>

            <label className="block">
              <span className="eyebrow block">Password</span>
              <input
                name="password"
                type="password"
                required
                autoComplete="current-password"
                className="mt-2.5 w-full rounded-xl border border-hair bg-paper px-4 py-3 text-[15px] text-ink outline-none transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
                placeholder="••••••••"
              />
            </label>

            <label className="block">
              <span className="eyebrow block">Organisation</span>
              <input
                name="tenantSlug"
                type="text"
                autoComplete="organization"
                className="mt-2.5 w-full rounded-xl border border-hair bg-paper px-4 py-3 text-[15px] text-ink outline-none transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
                placeholder="Optional — only if you work for several ISPs"
              />
            </label>

            <button
              type="submit"
              className="w-full rounded-xl bg-viridian px-4 py-3 text-sm font-medium text-white transition-colors duration-150 hover:bg-viridian-dark"
            >
              Sign in
            </button>
          </form>

          <div className="mt-6 flex justify-end">
            <Link
              href="/forgot-password"
              className="text-[13.5px] text-ink-muted transition-colors duration-150 hover:text-ink"
            >
              Forgot your password?
            </Link>
          </div>

          <div className="mt-8 space-y-2 border-t border-hair pt-6 text-[14px]">
            <p className="text-ink-muted">
              New to Tenvik?{" "}
              <Link href="/sign-up" className="font-medium text-viridian hover:underline">
                Create an account
              </Link>
            </p>
            <p className="text-ink-muted">
              Subscriber?{" "}
              <Link href="/portal/login" className="text-ink hover:underline">
                Go to the customer portal
              </Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
