import type { Metadata } from "next";
import Link from "next/link";
import { TenvikMark } from "@/components/site";

export const metadata: Metadata = {
  title: "Create your operator account — Tenvik",
  description: "Create a Tenvik operator account and start running your ISP on it.",
};

/**
 * Create an operator account.
 *
 * This posts to /api/auth/register, which creates the operator's
 * organisation, their administrator login, a chart of accounts and a set of
 * starter plans — in one transaction, so a half-built account is never left
 * behind.
 *
 * It used to render Clerk's <SignUp> and then create the organisation in a
 * second step. That split the signup in two, sent the operator through a
 * third-party flow to get into their own console, and broke whenever Clerk
 * was unhappy.
 *
 * The subscription PIN, the plan catalogue and the chart of accounts are
 * what make a new operator's first invoice possible. Creating them here,
 * with the account, is the whole difference between an operator who can
 * bill on day one and one who files a support ticket.
 */
export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;

  return (
    <div className="grid min-h-screen place-items-center bg-bone px-gutter py-section">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-8 flex items-center gap-2.5">
          <TenvikMark />
          <span className="text-[15px] font-semibold tracking-tight text-ink">
            Tenvik
          </span>
        </Link>

        <p className="eyebrow">Start here</p>
        <h1 className="display mb-2 mt-3 text-[32px] leading-[1.15] text-ink">
          Create your operator account.
        </h1>
        <p className="mb-8 text-[15px] leading-relaxed text-ink-muted">
          You get an organisation, an administrator login, a chart of accounts
          and a set of starter plans. The first invoice is a button away.
        </p>

        {params.error ? (
          <p className="mb-6 rounded-xl border border-copper/30 bg-copper-wash px-4 py-3 text-[14px] leading-relaxed text-ink">
            {params.error}
          </p>
        ) : null}

        <form action="/api/auth/register" method="post" className="space-y-5">
          <label className="block">
            <span className="eyebrow block">Company name</span>
            <input
              name="organisation"
              required
              autoComplete="organization"
              placeholder="Kilimani Networks"
              className="mt-2.5 h-control w-full rounded-xl border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
            />
          </label>

          <label className="block">
            <span className="eyebrow block">Your name</span>
            <input
              name="yourName"
              required
              autoComplete="name"
              placeholder="Grace Wanjiru"
              className="mt-2.5 h-control w-full rounded-xl border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
            />
          </label>

          <label className="block">
            <span className="eyebrow block">Email</span>
            <input
              type="email"
              name="email"
              required
              autoComplete="email"
              placeholder="you@yourisp.co.ke"
              className="mt-2.5 h-control w-full rounded-xl border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
            />
          </label>

          <label className="block">
            <span className="eyebrow block">Password</span>
            <input
              type="password"
              name="password"
              required
              minLength={8}
              autoComplete="new-password"
              className="mt-2.5 h-control w-full rounded-xl border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
            />
          </label>

          <label className="block">
            <span className="eyebrow block">Phone</span>
            <input
              name="phone"
              type="tel"
              required
              autoComplete="tel"
              placeholder="254712345009"
              className="mt-2.5 h-control w-full rounded-xl border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
            />
            <span className="mt-2 block text-[13px] leading-relaxed text-ink-faint">
              Required. It is how M-Pesa payment confirmations reach you.
            </span>
          </label>

          <button
            type="submit"
            className="focus-ring w-full min-h-control rounded-xl bg-viridian px-4 text-sm font-medium text-white transition-colors duration-150 hover:bg-viridian-dark [@media(pointer:coarse)]:min-h-control-touch"
          >
            Create the account
          </button>
        </form>

        <p className="mt-8 text-center text-[14px] text-ink-muted">
          Already have one?{" "}
          <Link href="/login" className="text-ink underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
