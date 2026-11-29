import Link from "next/link";
import { TenvikMark } from "@/components/site";

export const metadata = {
  title: "Set a new password — Tenvik",
  description: "Choose a new password for your Tenvik operator account.",
};

/**
 * Set a new password.
 *
 * The token comes from the emailed link and the token alone. There is no
 * organisation in it, because the credential belongs to the person: one
 * password sets it for every organisation they are in.
 */
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; error?: string }>;
}) {
  const params = await searchParams;
  const token = params.token ?? "";
  const usable = Boolean(token);

  return (
    <div className="flex min-h-screen flex-col bg-site-raised">
      <header className="border-b border-site-hair bg-site-panel">
        <div className="mx-auto flex h-16 max-w-site items-center justify-between px-gutter">
          <Link href="/" className="flex items-center gap-2.5">
            <TenvikMark className="ring-1 ring-white/20" />
            <span className="text-[15px] font-semibold tracking-tight text-site-ink">
              Tenvik
            </span>
          </Link>
          <Link
            href="/login"
            className="text-[14px] text-site-muted transition-colors duration-150 hover:text-site-ink"
          >
            Back to sign in
          </Link>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-gutter py-section">
        <div className="w-full max-w-sm">
          <p className="site-label">Password reset</p>
          <h1 className="display mt-3 text-[34px] leading-[1.12] text-site-ink">
            Choose a new password.
          </h1>

          {!usable ? (
            <div className="mt-6 rounded-xl border border-site-copper/30 bg-site-copper/[0.07] px-4 py-3.5">
              <p className="text-[14px] leading-relaxed text-site-ink">
                This link is missing its token. Request a fresh one and use the
                link from that email.
              </p>
              <Link
                href="/forgot-password"
                className="mt-3 inline-flex rounded-xl bg-site-accent px-4 py-2.5 text-sm font-medium text-site-ground transition-colors duration-150 hover:bg-site-accentLight"
              >
                Request a new link
              </Link>
            </div>
          ) : (
            <>
              <p className="mt-3 text-[15px] leading-relaxed text-site-muted">
                Setting a new password signs out every other session on this
                account, in every organisation. It is one password, so one
                change covers all of them.
              </p>

              {params.error && (
                <p className="mt-6 rounded-xl border border-site-copper/30 bg-site-copper/[0.07] px-4 py-3 text-[14px] text-site-ink">
                  {params.error}
                </p>
              )}

              <form
                action="/api/auth/reset-password"
                method="post"
                className="mt-8 space-y-5"
              >
                <input type="hidden" name="token" value={token} />

                <label className="block">
                  <span className="site-label block">New password</span>
                  <input
                    name="password"
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    className="mt-2.5 h-control w-full rounded-xl border border-site-hair bg-site-panel px-4 text-[15px] text-site-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-site-faint focus:border-site-accent"
                    placeholder="At least eight characters"
                  />
                </label>

                <label className="block">
                  <span className="site-label block">Confirm new password</span>
                  <input
                    name="confirmPassword"
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    className="mt-2.5 h-control w-full rounded-xl border border-site-hair bg-site-panel px-4 text-[15px] text-site-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-site-faint focus:border-site-accent"
                    placeholder="Type it again"
                  />
                </label>

                <button
                  type="submit"
                  className="focus-ring w-full min-h-control rounded-xl bg-site-accent px-4 text-sm font-medium text-site-ground transition-colors duration-150 hover:bg-site-accentLight [@media(pointer:coarse)]:min-h-control-touch"
                >
                  Set new password
                </button>
              </form>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
