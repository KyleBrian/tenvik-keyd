import type { Metadata } from "next";
import Link from "next/link";
import { TenvikMark } from "@/components/site";

export const metadata: Metadata = {
  title: "Sign in — Tenvik",
  description: "Sign in to the Tenvik operator console.",
};

/**
 * Operator sign in.
 *
 * THE PLATFORM'S OWN, NOT CLERK'S
 *
 * This form posts to /api/auth/login, which checks a scrypt hash in the
 * platform's own database and issues the `isp_session` cookie. It has
 * always worked, it is covered by the release gate, and it does not depend
 * on anything outside this codebase.
 *
 * It used to render Clerk's <SignIn> component instead. That put a third
 * party between an operator and their own console, and when Clerk was
 * misconfigured — or simply configured, because a key was in the
 * environment — the sign-in page redirected itself away and threw a
 * Server Components error on its way out.
 *
 * Clerk, if it is switched on, is the WEBSITE's account layer. It is not
 * how an operator signs in, and a subscriber does not use it either.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const params = await searchParams;

  return (
    <div className="grid min-h-screen place-items-center bg-bone px-6 py-16">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-8 flex items-center gap-2.5">
          <TenvikMark />
          <span className="text-[15px] font-semibold tracking-tight text-ink">
            Tenvik
          </span>
        </Link>

        <p className="eyebrow">Operator console</p>
        <h1 className="display mb-2 mt-3 text-[32px] leading-[1.15] text-ink">
          Sign in.
        </h1>
        <p className="mb-8 text-[15px] leading-relaxed text-ink-muted">
          The email and password your operator account was created with.
        </p>

        {params.error ? (
          <p className="mb-6 rounded-xl border border-copper/30 bg-copper-wash px-4 py-3 text-[14px] leading-relaxed text-ink">
            {params.error}
          </p>
        ) : null}

        <form action="/api/auth/login" method="post" className="space-y-5">
          {params.next ? (
            <input type="hidden" name="next" value={params.next} />
          ) : null}

          <label className="block">
            <span className="eyebrow block">Email</span>
            <input
              type="email"
              name="email"
              required
              autoComplete="email"
              placeholder="you@yourisp.co.ke"
              className="mt-2.5 w-full rounded-xl border border-hair bg-paper px-4 py-3 text-[15px] text-ink outline-none transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
            />
          </label>

          <label className="block">
            <span className="eyebrow block">Password</span>
            <input
              type="password"
              name="password"
              required
              autoComplete="current-password"
              className="mt-2.5 w-full rounded-xl border border-hair bg-paper px-4 py-3 text-[15px] text-ink outline-none transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
            />
          </label>

          <label className="block">
            <span className="eyebrow block">Organisation</span>
            <input
              name="tenantSlug"
              placeholder="only if you work for more than one ISP"
              className="mt-2.5 w-full rounded-xl border border-hair bg-paper px-4 py-3 text-[15px] text-ink outline-none transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
            />
            <span className="mt-2 block text-[13px] leading-relaxed text-ink-faint">
              Only needed if the same email works for more than one ISP.
            </span>
          </label>

          <button
            type="submit"
            className="w-full rounded-xl bg-viridian px-4 py-3 text-sm font-medium text-white transition-colors duration-150 hover:bg-viridian-dark"
          >
            Sign in
          </button>
        </form>

        <p className="mt-8 text-center text-[14px] text-ink-muted">
          No account yet?{" "}
          <Link href="/sign-up" className="text-ink underline">
            Create one
          </Link>
        </p>

        <p className="mt-6 border-t border-hair pt-6 text-center text-[13.5px] leading-relaxed text-ink-faint">
          <Link href="/portal/login" className="hover:text-ink">
            Subscriber? Check your bill
          </Link>
        </p>
      </div>
    </div>
  );
}
