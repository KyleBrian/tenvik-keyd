import type { Metadata } from "next";
import Link from "next/link";
import { TenvikMark } from "@/components/site";

export const metadata: Metadata = {
  title: "Create your operator account — Tenvik",
  description:
    "Create a Tenvik account for your ISP in a minute. You get the console, the chart of accounts and a starter set of plans — no card, no sales call.",
};

/**
 * Create an operator account.
 *
 * This is the product's own signup, not the website's evaluation account:
 * it creates a tenant, its first administrator, the chart of accounts and
 * five starter plans, and signs you straight in.
 *
 * The page is explicit about what you do and do not get, because the things
 * you do not get are the things that take a phone call and a certificate
 * from the tax authority.
 */
export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;

  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_1.05fr]">
      {/* The pitch. */}
      <div className="hidden flex-col justify-between gap-10 overflow-y-auto bg-ink p-12 lg:flex">
        <Link href="/" className="flex items-center gap-2.5 text-white">
          <TenvikMark className="ring-1 ring-white/20" />
          <span className="text-[15px] font-semibold tracking-tight">Tenvik</span>
        </Link>

        <div className="max-w-md">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-white/40">
            Your account
          </p>
          <h1 className="display mt-4 text-[40px] leading-[1.1] text-white">
            Working in a minute.
          </h1>
          <ul className="mt-8 space-y-3.5">
            {[
              "The operator console, with your own operator",
              "Your own ledger, ready to post into",
              "Starter plans you can rename or delete",
              "A trial plan to start subscribers on",
            ].map((item) => (
              <li key={item} className="flex gap-3 text-[15px] text-white/70">
                <span
                  aria-hidden="true"
                  className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-viridian-light"
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-white/40">
            Not included yet
          </p>
          <p className="mt-3 max-w-md text-[13.5px] leading-relaxed text-white/50">
            A Daraja paybill, a FreeRADIUS shared secret, a KRA taxpayer
            registration and an eTIMS certificate. Those are yours to arrange
            with the people who issue them, and we will walk you through each
            one.
          </p>
        </div>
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

          <p className="eyebrow">Create account</p>
          <h2 className="display mt-3 text-[32px] leading-tight text-ink">
            Start your operator account
          </h2>
          <p className="mt-2 text-[15px] text-ink-muted">
            No card. No sales call. You are in the console in a minute.
          </p>

          {params.error && (
            <div className="mt-6 rounded-xl border border-copper/30 bg-copper-wash px-4 py-3 text-[14px] text-ink">
              {params.error}
            </div>
          )}

          <form action="/api/auth/register" method="post" className="mt-8 space-y-5">
            <label className="block">
              <span className="eyebrow block">Your ISP</span>
              <input
                name="organisation"
                required
                maxLength={120}
                placeholder="Example Broadband Ltd"
                className="mt-2.5 w-full rounded-xl border border-hair bg-paper px-4 py-3 text-[15px] text-ink outline-none transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
              />
            </label>

            <label className="block">
              <span className="eyebrow block">Your name</span>
              <input
                name="yourName"
                required
                maxLength={120}
                autoComplete="name"
                placeholder="Alice Admin"
                className="mt-2.5 w-full rounded-xl border border-hair bg-paper px-4 py-3 text-[15px] text-ink outline-none transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
              />
            </label>

            <label className="block">
              <span className="eyebrow block">Email</span>
              <input
                name="email"
                type="email"
                required
                autoComplete="email"
                placeholder="you@example.co.ke"
                className="mt-2.5 w-full rounded-xl border border-hair bg-paper px-4 py-3 text-[15px] text-ink outline-none transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
              />
            </label>

            <label className="block">
              <span className="eyebrow block">Phone</span>
              <input
                name="phone"
                type="tel"
                autoComplete="tel"
                placeholder="Optional"
                className="mt-2.5 w-full rounded-xl border border-hair bg-paper px-4 py-3 text-[15px] text-ink outline-none transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
              />
            </label>

            <label className="block">
              <span className="eyebrow block">Subscribers</span>
              <input
                name="subscriberCount"
                placeholder="Optional — e.g. 1,200"
                className="mt-2.5 w-full rounded-xl border border-hair bg-paper px-4 py-3 text-[15px] text-ink outline-none transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
              />
            </label>

            <label className="block">
              <span className="eyebrow block">Password</span>
              <input
                name="password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                placeholder="At least eight characters"
                className="mt-2.5 w-full rounded-xl border border-hair bg-paper px-4 py-3 text-[15px] text-ink outline-none transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
              />
            </label>

            <button
              type="submit"
              className="w-full rounded-xl bg-viridian px-4 py-3 text-sm font-medium text-white transition-colors duration-150 hover:bg-viridian-dark"
            >
              Create my account
            </button>
          </form>

          <p className="mt-8 border-t border-hair pt-6 text-[14px] text-ink-muted">
            Already have one?{" "}
            <Link href="/login" className="font-medium text-viridian hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
