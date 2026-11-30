import Link from "next/link";
import { notFound } from "next/navigation";
import { requireIdentity } from "@/lib/auth";
import { membershipForSlug, organisationForMember } from "@/lib/organisations";
import { recentActivity } from "@/lib/audit";
import { PageHeader } from "@/components/ui";
import { EnterConsole } from "./enter-console";

export const dynamic = "force-dynamic";

/**
 * One organisation.
 *
 * A SUMMARY, NOT THE CONSOLE.
 *
 * It answers "is this the organisation I think it is, and is it doing
 * anything" — the members, the sites, the subscribers, and what has
 * happened lately. It is not a second console: everything here is
 * organisation-scoped data read through withTenant(), and the console
 * proper is one click away.
 *
 * ACCESS REQUIRES A MEMBERSHIP
 *
 * The check is against the membership, not against the session's
 * current organisation, because a session with no organisation is a
 * real session here.
 *
 * A slug that names no organisation and a slug that names one the
 * caller does not belong to produce the SAME answer: not found. The
 * difference between them is a list of every organisation on the
 * platform, and this page must not be it.
 */
export default async function OrganisationPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const session = await requireIdentity();
  const { slug } = await params;

  const membership = await membershipForSlug(session.identityId, slug);
  if (!membership) notFound();

  const summary = await organisationForMember(session.identityId, slug);
  if (!summary) notFound();

  const activity = await recentActivity(membership.tenantId, 12);

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href="/organisations" className="hover:text-emerald-400">
            ← All organisations
          </Link>
        }
        title={summary.name}
        description={`Your role here is ${summary.role.replace(/_/g, " ")}.`}
        action={
          <EnterConsole
            tenantId={summary.tenantId}
            archived={summary.tenantStatus === "archived"}
          />
        }
      />

      {summary.tenantStatus === "archived" ? (
        <div className="mb-6 rounded-panel border border-amber-500/30 bg-amber-500/10 px-4 py-3.5">
          <p className="text-[13.5px] leading-relaxed text-zinc-200">
            This organisation is archived. Its subscribers, invoices and
            ledger are all still there — nothing was destroyed — but no
            work is being done in it.
          </p>
        </div>
      ) : null}

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-panel border border-zinc-800 bg-zinc-800 lg:grid-cols-4">
        <div className="bg-zinc-900 px-5 py-4">
          <dt className="text-[12px] text-zinc-500">Members</dt>
          <dd className="mt-1 text-[24px] font-semibold text-zinc-50">
            {summary.members}
          </dd>
        </div>
        <div className="bg-zinc-900 px-5 py-4">
          <dt className="text-[12px] text-zinc-500">Sites</dt>
          <dd className="mt-1 text-[24px] font-semibold text-zinc-50">
            {summary.sites}
          </dd>
        </div>
        <div className="bg-zinc-900 px-5 py-4">
          <dt className="text-[12px] text-zinc-500">Subscribers</dt>
          <dd className="mt-1 text-[24px] font-semibold text-zinc-50">
            {summary.subscribers}
          </dd>
        </div>
        <div className="bg-zinc-900 px-5 py-4">
          <dt className="text-[12px] text-zinc-500">Last used</dt>
          <dd className="mt-1 text-[17px] font-medium text-zinc-100">
            {summary.lastUsedAt
              ? new Date(summary.lastUsedAt).toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  timeZone: "UTC",
                })
              : "Never"}
          </dd>
        </div>
      </dl>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <section className="rounded-panel border border-zinc-800 bg-zinc-900">
          <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
            <h2 className="text-[15px] font-semibold text-zinc-50">Members</h2>
            <Link
              href={`/organisations/${summary.slug}/members`}
              className="text-[12.5px] text-emerald-400 hover:underline"
            >
              Manage members
            </Link>
          </div>
          <div className="px-5 py-4">
            <p className="text-[13px] leading-relaxed text-zinc-500">
              {summary.members === 0
                ? "Nobody is in this organisation yet."
                : `${summary.members} ${summary.members === 1 ? "person has" : "people have"} access to it. Access comes from a membership and nothing else.`}
            </p>
          </div>
        </section>

        <section className="rounded-panel border border-zinc-800 bg-zinc-900">
          <div className="border-b border-zinc-800 px-5 py-4">
            <h2 className="text-[15px] font-semibold text-zinc-50">
              Recent activity
            </h2>
          </div>
          <div className="px-5 py-4">
            {activity.length === 0 ? (
              <p className="text-[13px] leading-relaxed text-zinc-500">
                Nothing has happened here yet.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {activity.map((entry) => (
                  <li
                    key={entry.id}
                    className="flex items-baseline justify-between gap-3 text-[13px]"
                  >
                    <span className="truncate text-zinc-300">
                      {entry.action.replace(/[._]/g, " ")}
                    </span>
                    <span className="shrink-0 text-[11.5px] text-zinc-600">
                      {new Date(entry.createdAt).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                        timeZone: "UTC",
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
