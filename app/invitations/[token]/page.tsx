import Link from "next/link";
import { getSession } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { AcceptInvitation } from "./accept-button";

export const dynamic = "force-dynamic";

/**
 * Accept an invitation.
 *
 * THE LINK IS THE SECRET, AND THE SESSION IS THE PERSON
 *
 * The token in the URL says somebody was invited. The session says who
 * is accepting. The invitation's email address is not consulted at
 * all — it is where the link was sent, nothing more.
 *
 * So the person who accepts may be somebody other than the person who
 * was invited, and that is allowed. The link is the credential, and it
 * is treated like one: single use, expiring, revocable.
 *
 * A person who is not signed in is asked to sign in first — not sent to
 * a third party, and not shown a form that would take the token's value
 * and post it somewhere else. The token stays in the URL the whole
 * time.
 */
export default async function InvitationPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const next = `/invitations/${encodeURIComponent(token)}`;

  // getSession(), not requireIdentity(): the redirect inside
  // requireIdentity() is a thrown control-flow signal, and catching it
  // here would turn "not signed in" into an error page instead of the
  // invitation.
  const session = await getSession();

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        eyebrow="Organisation invitation"
        title="You have been invited"
        description={
          session
            ? "Accepting adds you to the organisation with the role the invitation carries. It does not change your password, and it does not affect the other organisations you are in."
            : "Sign in to accept this invitation."
        }
      />

      {session ? (
        <AcceptInvitation token={token} fullName={session.fullName} />
      ) : (
        <div className="rounded-panel border border-zinc-800 bg-zinc-900 p-5">
          <p className="text-[13.5px] leading-relaxed text-zinc-400">
            The invitation is waiting for you. Sign in — or create an
            account, if this is your first time — and then accept it.
          </p>
          <div className="mt-4 flex flex-wrap gap-2.5">
            <Link
              href={`/login?next=${encodeURIComponent(next)}`}
              className="rounded-panel bg-emerald-500 px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-emerald-600"
            >
              Sign in
            </Link>
            <Link
              href={`/sign-up?next=${encodeURIComponent(next)}`}
              className="rounded-panel border border-zinc-800 px-4 py-2 text-[13px] font-medium text-zinc-300 transition-colors hover:border-zinc-700"
            >
              Create an account
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
