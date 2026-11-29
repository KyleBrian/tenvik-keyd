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
 * IT IS THE ONLY SIGN-IN
 *
 * There used to be a second one, offered by a third party, and the
 * platform stitched the two accounts together by matching email
 * addresses. That stitch was the authorisation hole: a lookup by
 * address is a lookup by something anybody can type.
 *
 * So there is one account layer now — an identity, one password, one
 * session — and this is its form.
 *
 * WHY IT IS A PLAIN FORM POST
 *
 * Because it works without JavaScript, and because a sign-in form that
 * needs JavaScript to appear is a sign-in form that does not appear for
 * the people whose browser is old, whose network is slow, or whose
 * script is blocked by an extension. The page is a page.
 */

export function OperatorSignIn({
  next,
  error,
}: {
  next?: string;
  error?: string;
}) {
  return (
    <form action="/api/auth/login" method="post" className="space-y-5">
      {next ? <input type="hidden" name="next" value={next} /> : null}

      {error ? (
        <p className="rounded-xl border border-site-copper/30 bg-site-copper/[0.07] px-4 py-3 text-[14px] leading-relaxed text-site-ink">
          {error}
        </p>
      ) : null}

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
          autoComplete="current-password"
          className="mt-2.5 h-control w-full rounded-xl border border-site-hair bg-site-panel px-4 text-[15px] text-site-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-site-faint focus:border-site-accent"
        />
      </label>

      <button
        type="submit"
        className="focus-ring w-full min-h-control rounded-xl bg-site-accent px-4 text-sm font-medium text-site-ground transition-colors duration-150 hover:bg-site-accentLight [@media(pointer:coarse)]:min-h-control-touch"
      >
        Sign in to the console
      </button>
    </form>
  );
}
