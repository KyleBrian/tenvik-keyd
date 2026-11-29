import type { Metadata } from "next";
import Link from "next/link";
import { TenvikMark } from "@/components/site";

export const metadata: Metadata = {
  title: "Create your operator account — Tenvik",
  description: "Create a Tenvik operator account and start running your ISP on it.",
};

/**
 * Create an account.
 *
 * This posts to /api/auth/register, which creates the PERSON: an
 * identity with one credential. It does not create an organisation.
 *
 * THAT IS A CHANGE, AND IT IS THE POINT
 *
 * The signup used to create a tenant, an administrator staff row, a
 * chart of accounts and a set of starter plans in one transaction, with
 * the person as the third item in the list. Now the person is the
 * first item, and the organisation is created afterwards, by them, at
 * /organisations.
 *
 * Which means a signup can no longer half-create an organisation, an
 * organisation can be created by exactly one code path, and a person
 * can run as many organisations as they like without a second
 * credential.
 *
 * It used to render a third-party sign-up widget and then create the
 * organisation in a second step, which split the signup in two and sent
 * the operator through somebody else's flow to get into their own
 * console.
 */
export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;

  return (
    <div className="grid min-h-screen place-items-center bg-site-raised px-gutter py-section">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-8 flex items-center gap-2.5">
          <TenvikMark />
          <span className="text-[15px] font-semibold tracking-tight text-site-ink">
            Tenvik
          </span>
        </Link>

        <p className="site-label">Start here</p>
        <h1 className="display mb-2 mt-3 text-[32px] leading-[1.15] text-site-ink">
          Create your operator account.
        </h1>
        <p className="mb-8 text-[15px] leading-relaxed text-site-muted">
          One account, one password, and every organisation you run. You will
          create your first organisation next.
        </p>

        {params.error ? (
          <p className="mb-6 rounded-xl border border-site-copper/30 bg-site-copper/[0.07] px-4 py-3 text-[14px] leading-relaxed text-site-ink">
            {params.error}
          </p>
        ) : null}

        <form action="/api/auth/register" method="post" className="space-y-5">
          <label className="block">
            <span className="site-label block">Your name</span>
            <input
              name="yourName"
              required
              autoComplete="name"
              placeholder="Grace Wanjiru"
              className="mt-2.5 h-control w-full rounded-xl border border-site-hair bg-site-panel px-4 text-[15px] text-site-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-site-faint focus:border-site-accent"
            />
          </label>

          <label className="block">
            <span className="site-label block">Email</span>
            <input
              type="email"
              name="email"
              required
              autoComplete="email"
              placeholder="you@yourisp.co.ke"
              className="mt-2.5 h-control w-full rounded-xl border border-site-hair bg-site-panel px-4 text-[15px] text-site-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-site-faint focus:border-site-accent"
            />
          </label>

          <label className="block">
            <span className="site-label block">Password</span>
            <input
              type="password"
              name="password"
              required
              minLength={8}
              autoComplete="new-password"
              className="mt-2.5 h-control w-full rounded-xl border border-site-hair bg-site-panel px-4 text-[15px] text-site-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-site-faint focus:border-site-accent"
            />
          </label>

          <label className="block">
            <span className="site-label block">Phone</span>
            <input
              name="phone"
              type="tel"
              required
              autoComplete="tel"
              placeholder="254712345009"
              className="mt-2.5 h-control w-full rounded-xl border border-site-hair bg-site-panel px-4 text-[15px] text-site-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-site-faint focus:border-site-accent"
            />
            <span className="mt-2 block text-[13px] leading-relaxed text-site-faint">
              Required. It is how M-Pesa payment confirmations reach you.
            </span>
          </label>

          <button
            type="submit"
            className="focus-ring w-full min-h-control rounded-xl bg-site-accent px-4 text-sm font-medium text-site-ground transition-colors duration-150 hover:bg-site-accentLight [@media(pointer:coarse)]:min-h-control-touch"
          >
            Create the account
          </button>
        </form>

        <p className="mt-8 text-center text-[14px] text-site-muted">
          Already have one?{" "}
          <Link href="/login" className="text-site-ink underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
