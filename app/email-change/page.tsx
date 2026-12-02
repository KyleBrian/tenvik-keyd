import Link from "next/link";
import { EmailChangeConfirmation } from "@/app/account/email-confirmation";

export const dynamic = "force-dynamic";

export default async function EmailChangePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : null;
  const returnTo = token
    ? `/email-change?token=${encodeURIComponent(token)}`
    : "/email-change";
  const signInUrl = `/login?next=${encodeURIComponent(returnTo)}`;

  return (
    <main className="mx-auto max-w-3xl px-5 py-12">
      <p className="text-[12px] text-zinc-500">Tenvik account security</p>
      <h1 className="mt-2 text-[28px] font-semibold tracking-[-0.015em] text-zinc-50">
        Confirm email change.
      </h1>
      <p className="mt-2 max-w-xl text-[13px] leading-relaxed text-zinc-400">
        Tenvik requires separate confirmation from both the current and new
        email addresses before changing the address used to sign in.
      </p>
      {token ? (
        <>
          <div className="mt-7">
            <EmailChangeConfirmation token={token} />
          </div>
          <p className="mt-5 text-[13px] text-zinc-400">
            Not signed in to the account that requested this change?{" "}
            <Link href={signInUrl} className="text-emerald-400 hover:underline">
              Sign in and return to this confirmation
            </Link>
            .
          </p>
        </>
      ) : (
        <p className="mt-7 rounded-panel border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-[13px] text-amber-200">
          This confirmation link is incomplete. Open the full link from your email.
        </p>
      )}
      <Link href="/" className="mt-6 inline-block text-[13px] text-emerald-400 hover:underline">
        Return to Tenvik
      </Link>
    </main>
  );
}
