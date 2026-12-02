import Link from "next/link";
import { requireIdentity } from "@/lib/auth";
import { organisationSummaries } from "@/lib/organisations";
import { getPrisma } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { CreateOrganisationForm } from "./create-form";

export const dynamic = "force-dynamic";

/**
 * The platform home.
 *
 * THE LIST OF YOUR ORGANISATIONS
 *
 * This is the page the console switcher was pretending to be. Before
 * this change, the only way to see which organisations you were in was
 * to open the switcher and look at it — and if you were not in any,
 * there was nothing at all to look at.
 *
 * The counts are computed by iterating your own memberships and reading
 * inside each organisation. There is no platform-wide count anywhere
 * behind this page.
 *
 * NO ORGANISATION IS A NORMAL STATE
 *
 * A person who has signed up and has not created an organisation is
 * not a broken account. They are the person this page was built for:
 * here is where you make your first organisation, or take the one you
 * have been invited to.
 */
export default async function OrganisationsPage({
  searchParams,
}: {
  searchParams: Promise<{ welcome?: string }>;
}) {
  const session = await requireIdentity();
  const params = await searchParams;

  const summaries = await organisationSummaries(session.identityId);

  // The phone number is account settings, not organisation settings, so
  // it lives on the identity. It is read here only to prefill the form.
  const identity = await getPrisma().identity.findUnique({
    where: { id: session.identityId },
    select: { phone: true },
  });

  return (
    <>
      <PageHeader
        eyebrow="Your organisations"
        title={`Good to see you, ${session.fullName.split(" ")[0]}.`}
        description={
          summaries.length === 0
            ? "You are not in an organisation yet. Create one, or accept an invitation from somebody who already runs one."
            : "Every organisation you belong to, and what it is worth right now."
        }
      />

      {params.welcome === "1" ? (
        <div className="mb-6 rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-4 py-3.5">
          <p className="text-[13.5px] leading-relaxed text-zinc-200">
            Your account is ready. It works in every organisation you join,
            so you will only ever have one password.
          </p>
        </div>
      ) : null}

      {summaries.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-2">
          {summaries.map((summary) => (
            <article
              key={summary.tenantId}
              className="rounded-panel border border-zinc-800 bg-zinc-900 p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="truncate text-[16px] font-semibold text-zinc-50">
                    <Link
                      href={`/organisations/${summary.slug}`}
                      className="hover:text-emerald-400"
                    >
                      {summary.name}
                    </Link>
                  </h2>
                  <p className="mt-1 text-[12.5px] text-zinc-500">
                    {summary.role.replace(/_/g, " ")}
                    {summary.tenantStatus === "archived"
                      ? " · archived"
                      : ""}
                    {summary.lastUsedAt
                      ? ` · used ${new Date(summary.lastUsedAt).toLocaleDateString(
                          "en-GB",
                          {
                            day: "numeric",
                            month: "short",
                            timeZone: "UTC",
                          },
                        )}`
                      : ""}
                  </p>
                </div>

                <Link
                  href={`/organisations/${summary.slug}`}
                  className="shrink-0 rounded-panel border border-zinc-800 px-3 py-1.5 text-[12.5px] text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-50"
                >
                  Open
                </Link>
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-px sm:grid-cols-4 overflow-hidden rounded-panel border border-zinc-800 bg-zinc-800">
                <div className="bg-zinc-900 px-3 py-2.5">
                  <dt className="text-[11.5px] text-zinc-500">Members</dt>
                  <dd className="text-[17px] font-semibold text-zinc-100">
                    {summary.members}
                  </dd>
                </div>
                <div className="bg-zinc-900 px-3 py-2.5">
                  <dt className="text-[11.5px] text-zinc-500">Sites</dt>
                  <dd className="text-[17px] font-semibold text-zinc-100">
                    {summary.sites}
                  </dd>
                </div>
                <div className="bg-zinc-900 px-3 py-2.5">
                  <dt className="text-[11.5px] text-zinc-500">Service records</dt>
                  <dd className="text-[17px] font-semibold text-zinc-100">
                    {summary.subscribers}
                  </dd>
                </div>
                <div className="bg-zinc-900 px-3 py-2.5">
                  <dt className="text-[11.5px] text-zinc-500">Billable subscribers</dt>
                  <dd className="text-[17px] font-semibold text-zinc-100">
                    {summary.billableSubscribers}
                  </dd>
                </div>
              </dl>
            </article>
          ))}
        </div>
      ) : null}

      <section
        id="create"
        className="mt-8 scroll-mt-20 rounded-panel border border-zinc-800 bg-zinc-900"
      >
        <div className="border-b border-zinc-800 px-5 py-4">
          <h2 className="text-[15px] font-semibold text-zinc-50">
            Create an organisation
          </h2>
          <p className="mt-1 text-[13px] leading-relaxed text-zinc-500">
            An organisation is your ISP: its subscribers, its routers, its
            billing. You can run as many as you like, and they all use the
            one password you already have.
          </p>
        </div>

        <div className="p-5">
          <CreateOrganisationForm phone={identity?.phone ?? null} />
        </div>
      </section>
    </>
  );
}
