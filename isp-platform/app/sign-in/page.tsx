import type { Metadata } from "next";
import { AccountShell } from "@/components/account-shell";
import { SignInWidget } from "@/components/clerk-widgets";
import { SiteShell } from "@/components/site";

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
 * Clerk is only mounted when its keys are present, and that decision is made
 * here on the server because it depends on a secret key that must never
 * reach the browser.
 */
export default function SignInPage() {
  const enabled = Boolean(
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY,
  );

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
