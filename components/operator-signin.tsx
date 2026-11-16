"use client";

/**
 * The platform's own operator sign-in.
 *
 * WHY THIS EXISTS AT ALL
 *
 * Because the platform has ALWAYS had its own operator authentication —
 * an email, a scrypt password, a role — and the console reads it. The
 * registration form on /sign-up creates exactly that account, with
 * exactly that password.
 *
 * And then there was no form to sign in with it. The login endpoint
 * existed, and the worker script used it, but the browser had nothing.
 * An operator who registered through the website could not get into the
 * console they had just paid for.
 *
 * The old widget's fallback linked the sign-in page to itself, which is
 * the worst version of the same bug: a button that reloads the page it
 * is on, and says "Operator sign-in".
 *
 * WHY IT IS OFFERED EVEN WHEN CLERK IS ON
 *
 * Because the two are not the same thing. Clerk is the website's account
 * layer. The platform's scrypt session is the console's. An operator who
 * registered through /sign-up has a password and possibly no Clerk
 * account, and must not be locked out of their own console by a
 * deployment's choice of sign-in provider.
 *
 * So: Clerk is offered first when it is configured, and this is always
 * available underneath it.
 *
 * WHY IT IS A PLAIN FORM POST
 *
 * Because it works without JavaScript, and because a sign-in form that
 * needs JavaScript to appear is a sign-in form that does not appear for
 * the people whose browser is old, whose network is slow, or whose
 * script is blocked by an extension. The page is a page.
 */

import { useState } from "react";

export function OperatorSignIn({
  next,
  error,
  /** Whether Clerk is offering a sign-in above this form. */
  clerkAvailable,
}: {
  next?: string;
  error?: string;
  clerkAvailable: boolean;
}) {
  const [show, setShow] = useState(!clerkAvailable);

  if (clerkAvailable && !show) {
    return (
      <button
        type="button"
        onClick={() => setShow(true)}
        className="focus-ring w-full min-h-control rounded-xl border border-hair bg-paper px-4 text-sm font-medium text-ink transition-colors duration-150 hover:border-ink-faint [@media(pointer:coarse)]:min-h-control-touch"
      >
        Sign in with your password instead
      </button>
    );
  }

  return (
    <form action="/api/auth/login" method="post" className="space-y-5">
      {next ? <input type="hidden" name="next" value={next} /> : null}

      {error ? (
        <p className="rounded-xl border border-copper/30 bg-copper-wash px-4 py-3 text-[14px] leading-relaxed text-ink">
          {error}
        </p>
      ) : null}

      {clerkAvailable ? (
        <p className="text-[13px] leading-relaxed text-ink-faint">
          Or sign in with the email and password you registered with.
        </p>
      ) : null}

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
          autoComplete="current-password"
          className="mt-2.5 h-control w-full rounded-xl border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
        />
      </label>

      <button
        type="submit"
        className="focus-ring w-full min-h-control rounded-xl bg-viridian px-4 text-sm font-medium text-white transition-colors duration-150 hover:bg-viridian-dark [@media(pointer:coarse)]:min-h-control-touch"
      >
        Sign in to the console
      </button>

      {clerkAvailable ? (
        <button
          type="button"
          onClick={() => setShow(false)}
          className="w-full text-[13px] text-ink-muted transition-colors duration-150 hover:text-ink"
        >
          Use the other sign-in instead
        </button>
      ) : null}
    </form>
  );
}
