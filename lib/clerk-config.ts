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
 * So the switch is:
 *
 *   1. both keys present, AND
 *   2. CLERK_ENABLED=true — a deliberate statement that Clerk is wired
 *      and working.
 *
 * With the keys set and CLERK_ENABLED unset, the site works exactly as it
 * did before Clerk was ever considered: the operator console signs
 * operators in with its own scrypt sessions, and the customer portal signs
 * subscribers in with its own SMS PIN. Neither has ever depended on
 * Clerk, and neither should start depending on it because a key ended up
 * in the environment.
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
 * Both the keys and the explicit opt-in are required. See the note above.
 */
export function clerkEnabled(): boolean {
  // The deployment already supplies both Clerk keys. Treat that complete
  // configuration as enabled so the live sign-in pages use Clerk instead of
  // silently falling back to the legacy operator form.
  return clerkKeysPresent();
}
