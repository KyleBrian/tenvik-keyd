import Link from "next/link";
import { notFound } from "next/navigation";
import { requireIdentity } from "@/lib/auth";
import { membershipForSlug, organisationForMember } from "@/lib/organisations";
import { recentActivity } from "@/lib/audit";
import { PageHeader } from "@/components/ui";
import { EnterConsole } from "./enter-console";
import { WorkspaceNameForm } from "./workspace-name-form";
import { can, type StaffRole } from "@/lib/routes";

export const dynamic = "force-dynamic";

/**
 * One workspace.
 *
 * A SUMMARY, NOT THE CONSOLE.
 *
 * It answers "is this the workspace I think it is, and is it doing
 * anything" — the members, the sites, the subscribers, and what has
 * happened lately. It is not a second console: everything here is
 * workspace-scoped data read through withTenant(), and the console
 * proper is one click away.
 *
 * ACCESS REQUIRES A MEMBERSHIP
 *
 * The check is against the membership, not against the session's
 * current workspace, because a session with no workspace is a
 * real session here.
 *
 * A slug that names no workspace and a slug that names one the
 * caller does not belong to produce the SAME answer: not found. The
 * difference between them is a list of every workspace on the
 * platform, and this page must not be it.
 */
export default async function WorkspacePage({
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
          <Link href="/workspaces" className="hover:text-emerald-400">
            ← All workspaces
          </Link>
        }
        title={summary.name}
        description="Manage the workspace name, people and access."
        action={
          <EnterConsole
            tenantId={summary.tenantId}
            archived={summary.tenantStatus === "archived"}
          />
        }
      />

      <section className="mb-6 rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-5">
        <h2 className="text-[14px] font-medium text-zinc-100">Workspace details</h2>
        <p className="mt-1 mb-4 text-[12.5px] text-zinc-500">This name appears across the console for everyone who belongs to this workspace.</p>
        <WorkspaceNameForm slug={slug} initialName={summary.name} canEdit={can(membership.role as StaffRole, "manageSettings")} />
      </section>

      <Link
        href={`/workspaces/${slug}/subscription`}
        className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800/80 bg-zinc-900/50 px-5 py-4 transition hover:border-emerald-500/40"
      >
        <span>
          <span className="block text-[14px] font-medium text-zinc-100">Tenvik subscription</span>
          <span className="mt-1 block text-[12px] text-zinc-500">View your platform plan, trial and payment status.</span>
        </span>
        <span className="text-[12px] font-medium text-emerald-400">Manage subscription →</span>
      </Link>

      {summary.tenantStatus === "archived" ? (
        <div className="mb-6 rounded-panel border border-amber-500/30 bg-amber-500/10 px-4 py-3.5">
          <p className="text-[13.5px] leading-relaxed text-zinc-200">
            This workspace is archived. Its subscribers, invoices and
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
              href={`/workspaces/${summary.slug}/members`}
              className="text-[12.5px] text-emerald-400 hover:underline"
            >
              Invite users
            </Link>
          </div>
          <div className="px-5 py-4">
            <p className="text-[13px] leading-relaxed text-zinc-500">
              {summary.members === 0
                ? "Nobody is in this workspace yet."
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
