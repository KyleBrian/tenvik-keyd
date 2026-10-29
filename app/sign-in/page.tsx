import type { Metadata } from "next";
import { AccountShell } from "@/components/account-shell";
import { SignInWidget } from "@/components/clerk-widgets";
import { SiteShell } from "@/components/site";
import { clerkEnabled } from "@/lib/clerk-config";

export const metadata: Metadata = {
  title: "Sign in — Tenvik",
  description:
    "Sign in to your Tenvik website account. Operator console access and subscriber portal access are separate sign-ins.",
};

/**
 * Website account sign-in.
 *
 * This is the ACCOUNT layer for the Tenvik website — the person evaluating
 * the product, the organisation they belong to, their profile. It is not the
 * operator console sign-in, which lives at /login, and it is not the
 * subscriber portal, which lives at /portal/login.
 *
 * Clerk is mounted only when it is switched on, and that decision is the
 * same one the root layout makes — see lib/clerk-config.ts. If the two
 * disagreed, this page would render Clerk's sign-in with no provider above
 * it, and the page would come down instead of asking for a password.
 */
export default function SignInPage() {
  const enabled = clerkEnabled();

  return (
    <SiteShell>
      <AccountShell
        eyebrow="Account"
        title={enabled ? "Sign in to your Tenvik account." : "Account sign-in is not switched on yet."}
        body={
          enabled
            ? "Your account is for the website: your organisation, your profile and your billing details. Operator access and subscriber access are separate, and each has its own sign-in."
            : "Account sign-in is not available on this deployment. Nothing is broken — it is simply not there to use. If you are trying to reach the operator console, that is a different sign-in and it is live now."
        }
      >
        <SignInWidget enabled={enabled} />
      </AccountShell>
    </SiteShell>
  );
}
