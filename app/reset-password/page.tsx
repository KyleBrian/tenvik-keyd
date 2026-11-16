import Link from "next/link";
import { TenvikMark } from "@/components/site";

export const metadata = {
  title: "Set a new password — Tenvik",
  description: "Choose a new password for your Tenvik operator account.",
};

/**
 * Set a new password.
 *
 * The token and the organisation come from the emailed link. There is no
 * form for choosing an organisation here on purpose: the token is only
 * meaningful inside the tenant it was issued for.
 */
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; tenant?: string; error?: string }>;
}) {
  const params = await searchParams;
  const token = params.token ?? "";
  const tenant = params.tenant ?? "";
  const usable = Boolean(token && tenant);

  return (
    <div className="flex min-h-screen flex-col bg-bone">
      <header className="border-b border-hair bg-paper">
        <div className="mx-auto flex h-16 max-w-site items-center justify-between px-gutter">
          <Link href="/" className="flex items-center gap-2.5">
            <TenvikMark className="ring-1 ring-white/20" />
            <span className="text-[15px] font-semibold tracking-tight text-ink">
              Tenvik
            </span>
          </Link>
          <Link
            href="/login"
            className="text-[14px] text-ink-muted transition-colors duration-150 hover:text-ink"
          >
            Back to sign in
          </Link>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-gutter py-section">
        <div className="w-full max-w-sm">
          <p className="eyebrow">Password reset</p>
          <h1 className="display mt-3 text-[34px] leading-[1.12] text-ink">
            Choose a new password.
          </h1>

          {!usable ? (
            <div className="mt-6 rounded-xl border border-copper/30 bg-copper-wash px-4 py-3.5">
              <p className="text-[14px] leading-relaxed text-ink">
                This link is missing its token. Request a fresh one and use the
                link from that email.
              </p>
              <Link
                href="/forgot-password"
                className="mt-3 inline-flex rounded-xl bg-viridian px-4 py-2.5 text-sm font-medium text-white transition-colors duration-150 hover:bg-viridian-dark"
              >
                Request a new link
              </Link>
            </div>
          ) : (
            <>
              <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
                Setting a new password signs out every other session on this
                account.
              </p>

              {params.error && (
                <p className="mt-6 rounded-xl border border-copper/30 bg-copper-wash px-4 py-3 text-[14px] text-ink">
                  {params.error}
                </p>
              )}

              <form
                action="/api/auth/reset-password"
                method="post"
                className="mt-8 space-y-5"
              >
                <input type="hidden" name="token" value={token} />
                <input type="hidden" name="tenantSlug" value={tenant} />

                <label className="block">
                  <span className="eyebrow block">New password</span>
                  <input
                    name="password"
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    className="mt-2.5 h-control w-full rounded-xl border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
                    placeholder="At least eight characters"
                  />
                </label>

                <label className="block">
                  <span className="eyebrow block">Confirm new password</span>
                  <input
                    name="confirmPassword"
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    className="mt-2.5 h-control w-full rounded-xl border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian"
                    placeholder="Type it again"
                  />
                </label>

                <button
                  type="submit"
                  className="focus-ring w-full min-h-control rounded-xl bg-viridian px-4 text-sm font-medium text-white transition-colors duration-150 hover:bg-viridian-dark [@media(pointer:coarse)]:min-h-control-touch"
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
