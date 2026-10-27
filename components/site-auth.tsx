"use client";

import Link from "next/link";
import {
  SignedIn,
  SignedOut,
  SignInButton,
  UserButton,
} from "@clerk/nextjs";

/**
 * The account controls in the site header.
 *
 * Clerk is the account layer for the WEBSITE — the person evaluating
 * Tenvik, the organisation they belong to, and their profile. It is not the
 * platform's authentication: operators sign in at /login and subscribers at
 * /portal/login, and those are the platform's own controls.
 *
 * When the Clerk keys are not configured, this renders honest plain links
 * instead of the Clerk components. The site still works; the sign-in page
 * says plainly what is missing and who to contact.
 */
export function SiteAuth({ enabled }: { enabled: boolean }) {
  if (!enabled) {
    return (
      <div className="flex items-center gap-1.5">
        <Link
          href="/sign-in"
          className="rounded-lg px-3 py-1.5 text-sm text-ink-muted transition-colors duration-150 hover:bg-paper hover:text-ink"
        >
          Sign in
        </Link>
        <Link
          href="/sign-up"
          className="rounded-xl bg-viridian px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-viridian-dark"
        >
          Get started
        </Link>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <SignedOut>
        <SignInButton mode="modal">
          <button
            type="button"
            className="rounded-lg px-3 py-1.5 text-sm text-ink-muted transition-colors duration-150 hover:bg-paper hover:text-ink"
          >
            Sign in
          </button>
        </SignInButton>
        <Link
          href="/sign-up"
          className="rounded-xl bg-viridian px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-viridian-dark"
        >
          Get started
        </Link>
      </SignedOut>
      <SignedIn>
        <Link
          href="/account"
          className="rounded-lg px-3 py-1.5 text-sm text-ink-muted transition-colors duration-150 hover:bg-paper hover:text-ink"
        >
          Account
        </Link>
        <UserButton />
      </SignedIn>
    </div>
  );
}
