import type { Metadata } from "next";
import { AccountWidget } from "@/components/clerk-widgets";
import { SiteShell } from "@/components/site";

export const metadata: Metadata = {
  title: "Account — Tenvik",
  description: "Your Tenvik website account.",
};

/**
 * The account page.
 *
 * The website account only. An operator working a subscriber's account uses
 * the console; a subscriber looking at their own bill uses the portal.
 */
export default function AccountPage() {
  const enabled = Boolean(
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY,
  );

  return (
    <SiteShell>
      <div className="mx-auto max-w-4xl px-6 py-16 md:py-20">
        <p className="eyebrow">Account</p>
        <h1 className="display mt-4 text-[34px] leading-[1.12] text-ink md:text-[42px]">
          Your account.
        </h1>
        <p className="mt-5 max-w-measure text-[17px] leading-relaxed text-ink-muted">
          The website account: your organisation, your profile and your billing
          details. It is not operator access and it is not a subscriber
          account, and it cannot see a subscriber&rsquo;s data.
        </p>

        <div className="mt-10">
          <AccountWidget enabled={enabled} />
        </div>
      </div>
    </SiteShell>
  );
}
