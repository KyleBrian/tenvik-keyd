import Link from "next/link";
import { redirect } from "next/navigation";
import { portalNeedsOperator } from "@/lib/portal/tenant";
import { getPortalSession } from "@/lib/portal/session";
import { TenvikMark } from "@/components/site";

export const metadata = {
  title: "Customer portal — Tenvik",
  description:
    "Check your balance, invoices and usage, and pay a bill by M-Pesa.",
};

/**
 * Customer portal sign-in.
 *
 * TWO STEPS, AND THE SECOND ONE IS THE POINT
 * -------------------------------------------
 * This form asks for the account number and the phone number. Neither is a
 * secret: both are printed on the bill and read out over the phone. What
 * they establish is only WHICH account to send a PIN to.
 *
 * No account information is returned from this form. The next screen asks
 * for a PIN that has been sent to the phone number on file, and until that
 * PIN comes back there is nothing to show.
 *
 * The form is a plain HTML post, so it works without JavaScript.
 *
 * The portal is light: a subscriber checking their bill on a phone in
 * daylight is not the same audience as an operator.
 */
export default async function PortalLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; sent?: string; account?: string; phone?: string }>;
}) {
  const params = await searchParams;
  const needsOperator = await portalNeedsOperator();
  const prefillAccount = params.account ?? "";
  const prefillPhone = params.phone ?? "";

  // A customer who is already signed in and comes back to the sign-in
  // page is sent to their account.
  //
  // Without this, the sign-in form is offered to somebody who is already
  // signed in, and asking them for their account number and a PIN they
  // do not have is a dead end. It reads as the portal not knowing who
  // they are, which is exactly the confusion the portal exists to
  // remove.
  const session = await getPortalSession();
  if (session) redirect("/portal");

  return (
    <div className="flex min-h-screen flex-col bg-bone">
      <header className="border-b border-hair bg-paper">
        <div className="mx-auto flex h-16 max-w-site items-center justify-between px-gutter">
          <Link href="/" className="flex items-center gap-2.5">
            <TenvikMark />
            <span className="text-[15px] font-semibold tracking-tight text-ink">
              Tenvik
            </span>
          </Link>
          <Link
            href="/login"
            className="text-[14px] text-ink-muted transition-colors duration-150 hover:text-ink"
          >
            Staff sign in
          </Link>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-gutter py-section">
        <div className="w-full max-w-sm">
          <p className="eyebrow">Customer portal</p>
          <h1 className="display mt-3 text-[34px] leading-[1.12] text-ink">
            Check your bill.
          </h1>
          <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
            Enter your account number and the phone number on the account. We
            will text you a PIN.
          </p>

          {params.error ? (
            <p className="mt-6 rounded-panel border border-copper/30 bg-copper-wash px-4 py-3 text-[14px] text-ink">
              {params.error}
            </p>
          ) : null}

          <form
            action="/api/portal/request-otp"
            method="post"
            className="mt-8 space-y-5"
          >
            {needsOperator ? (
              <label className="block">
                <span className="eyebrow block">Your provider</span>
                <input
                  name="tenantSlug"
                  placeholder="provider-slug"
                  className="mt-2.5 h-control w-full rounded-panel border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
                />
              </label>
            ) : null}

            <label className="block">
              <span className="eyebrow block">Account number</span>
              <input
                name="accountNumber"
                required
                defaultValue={prefillAccount}
                placeholder="ACC-0001"
                className="mt-2.5 h-control w-full rounded-panel border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
              />
            </label>

            <label className="block">
              <span className="eyebrow block">Phone number</span>
              <input
                name="phone"
                required
                defaultValue={prefillPhone}
                placeholder="254712345001"
                className="mt-2.5 h-control w-full rounded-panel border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
              />
            </label>

            <button
              type="submit"
              className="focus-ring w-full min-h-control rounded-panel bg-viridian px-4 text-sm font-medium text-white transition-colors duration-150 hover:bg-viridian-dark [@media(pointer:coarse)]:min-h-control-touch"
            >
              Send me a PIN
            </button>
          </form>

          <p className="mt-8 border-t border-hair pt-6 text-[13.5px] leading-relaxed text-ink-faint">
            The PIN is single-use and expires. We never show an account on the
            strength of an account number alone.
          </p>
        </div>
      </main>
    </div>
  );
}
