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
          <h1 className="text-xl font-semibold tracking-tight text-zinc-50">
            Enter your PIN
          </h1>
          <p className="mt-1 text-sm text-zinc-500">
            We sent it to the phone number on your account
          </p>
        </div>

        {params.error ? (
          <p className="mb-4 rounded-lg border border-rose-900/60 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {params.error}
          </p>
        ) : null}

        {params.dev ? (
          <p className="mb-4 rounded-lg border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-300">
            Development mode — your PIN is{" "}
            <span className="font-mono font-semibold">{params.dev}</span>
          </p>
        ) : null}

        <form
          action="/api/portal/verify"
          method="post"
          className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900/50 p-6"
        >
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-400">
              Account number
            </span>
            <input
              name="accountNumber"
              required
              defaultValue={account}
              placeholder="ACC-0001"
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-600/60"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-400">
              PIN
            </span>
            <input
              name="pin"
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              placeholder="123456"
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-lg tracking-[0.3em] text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-600/60"
            />
          </label>

          <button
            type="submit"
            className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500"
          >
            Sign in
          </button>
        </form>

        <p className="mt-4 text-center text-xs text-zinc-600">
          <Link href="/portal/login" className="text-zinc-400 hover:text-emerald-400">
            Use a different account
          </Link>
        </p>
      </div>
    </main>
  );
}
