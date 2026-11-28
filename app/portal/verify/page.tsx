import Link from "next/link";

/**
 * The PIN screen.
 *
 * The account number travels in the URL because the customer typed it
 * themselves a moment ago. That is not the same thing as taking an
 * identifier from the URL to decide whose data to show — the customer id
 * never appears in a URL, and the PIN is still required before anything is
 * shown.
 *
 * The `dev` parameter exists only when the platform is explicitly configured
 * to echo the PIN, and only outside production. It is a convenience for
 * running the portal without an SMS gateway, and it is refused in
 * production.
 */
export default async function PortalVerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string; dev?: string; error?: string }>;
}) {
  const params = await searchParams;
  const account = params.account ?? "";

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            Enter your PIN
          </h1>
          <p className="mt-1 text-sm text-ink0">
            We sent it to the phone number on your account
          </p>
        </div>

        {params.error ? (
          <p className="mb-4 rounded-panel border border-copper/30 bg-copper-wash px-3 py-2 text-xs text-ink">
            {params.error}
          </p>
        ) : null}

        {params.dev ? (
          <p className="mb-4 rounded-panel border border-copper/30 bg-copper-wash px-3 py-2 text-xs text-ink">
            Development mode — your PIN is{" "}
            <span className="font-mono font-semibold">{params.dev}</span>
          </p>
        ) : null}

        <form
          action="/api/portal/verify"
          method="post"
          className="space-y-4 rounded-panel border border-hair bg-paper p-6"
        >
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-ink-muted">
              Account number
            </span>
            <input
              name="accountNumber"
              required
              defaultValue={account}
              placeholder="ACC-0001"
              className="w-full rounded-panel border border-hair bg-paper px-3 py-2 text-sm text-ink focus-ring placeholder:text-ink-faint focus:border-viridian"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-ink-muted">
              PIN
            </span>
            <input
              name="pin"
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              placeholder="123456"
              className="w-full rounded-panel border border-hair bg-paper px-3 py-2 font-mono text-lg tracking-[0.3em] text-ink focus-ring placeholder:text-ink-faint focus:border-viridian"
            />
          </label>

          <button
            type="submit"
            className="w-full rounded-panel bg-viridian px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-viridian-dark"
          >
            Sign in
          </button>
        </form>

        <p className="mt-4 text-center text-xs text-ink-faint">
          <Link href="/portal/login" className="text-ink-muted hover:text-viridian">
            Use a different account
          </Link>
        </p>
      </div>
    </main>
  );
}
