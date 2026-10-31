/**
 * Is Clerk switched on for this deployment?
 *
 * ONE PLACE, so the middleware, the root layout and the pages cannot
 * disagree about it.
 *
 * WHY IT IS AN EXPLICIT OPT-IN AND NOT "THE KEYS ARE PRESENT"
 *
 * The keys being present is not enough. Clerk's `auth()` throws when
 * `clerkMiddleware()` is not installed in the middleware, and the root
 * layout reads the Clerk session during the server render — so a
 * deployment with the keys set and the middleware not wired took down
 * EVERY page in the application, including the customer portal, which has
 * nothing to do with Clerk. The symptom was "an error occurred in the
 * Server Components render" on pages nobody would expect to be affected.
 *
 * So the switch is the presence of both keys, and the middleware and the
 * layout read it from here so they cannot disagree.
 *
 * With neither key set, the site works exactly as it did before Clerk was
 * ever considered: the operator console signs operators in with its own
 * scrypt sessions, and the customer portal signs subscribers in with its
 * own SMS PIN. Neither has ever depended on Clerk, and neither should
 * start depending on it because a key ended up in the environment.
 *
 * The keys can be present for another reason entirely — the website's
 * account layer — and that must not be able to break the product.
 */

/** Are the Clerk keys present? */
export function clerkKeysPresent(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY &&
      process.env.CLERK_SECRET_KEY,
  );
}

/**
 * Is Clerk switched on?
 *
 * The keys being present IS the switch.
 *
 * An earlier version of this required CLERK_ENABLED=true as well, and
 * the note above explains why that seemed safer. But a deployment that
 * supplies both keys and does not set the flag ended up with the Clerk
 * sign-in buttons in the header and the legacy operator form behind
 * them — a page that looked signed-in and was not. Two ways in, and the
 * one the person actually used was not the one the platform was reading.
 *
 * The failure the opt-in was guarding against cannot happen any more,
 * because the middleware installs `clerkMiddleware()` on exactly this
 * switch, and the root layout mounts `ClerkProvider` on exactly this
 * switch. The two cannot be out of step.
 *
 * So: the keys present means Clerk is on, and it is on COMPLETELY.
 */
export function clerkEnabled(): boolean {
  return clerkKeysPresent();
}
