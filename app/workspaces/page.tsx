import Link from "next/link";
import { requireIdentity } from "@/lib/auth";
import { organisationSummaries } from "@/lib/organisations";
import { getPrisma } from "@/lib/db";
import { CreateWorkspaceForm } from "./create-form";
import { PLATFORM_TIERS } from "@/lib/platform/plans";

export const dynamic = "force-dynamic";

export default async function WorkspacesPage({
  searchParams,
}: {
  searchParams: Promise<{ welcome?: string; plan?: string; version?: string }>;
}) {
  const session = await requireIdentity();
  const params = await searchParams;
  const summaries = await organisationSummaries(session.identityId);
  const identity = await getPrisma().identity.findUnique({
    where: { id: session.identityId },
    select: { phone: true },
  });
  const selectedPlan = PLATFORM_TIERS.find(
    (tier) => tier.code === params.plan && String(tier.version) === params.version,
  ) ?? null;

  return (
    <div className="space-y-9">
      <section className="relative overflow-hidden rounded-[22px] border border-site-hair bg-[radial-gradient(ellipse_at_top_right,rgba(53,211,157,0.12),transparent_48%),linear-gradient(135deg,rgba(255,255,255,0.035),transparent_60%)] px-6 py-7 md:px-9 md:py-10">
        <div className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full border border-site-hair/70" />
        <div className="pointer-events-none absolute -right-5 -top-12 h-52 w-52 rounded-full border border-site-hair/50" />
        <div className="relative max-w-3xl">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-site-accent">Your Tenvik account</p>
          <h1 className="mt-4 font-display text-[34px] font-semibold leading-[1.08] tracking-[-0.035em] text-site-ink md:text-[46px]">Good to see you, {session.fullName.split(" ")[0]}.</h1>
          <p className="mt-4 max-w-[58ch] text-[14px] leading-7 text-site-muted md:text-[15px]">Choose an ISP workspace to continue, or create a new one. Each workspace keeps its own team, network, subscribers and billing data.</p>
          <div className="mt-6 flex flex-wrap gap-3 text-[11px] text-site-faint">
            <span className="rounded-full border border-site-hair bg-site-ground/60 px-3 py-1.5">{summaries.length} {summaries.length === 1 ? "workspace" : "workspaces"}</span>
            <span className="rounded-full border border-site-hair bg-site-ground/60 px-3 py-1.5">One Tenvik account</span>
          </div>
        </div>
      </section>

      {params.welcome === "1" ? <div className="rounded-xl border border-site-accent/25 bg-site-accent/[0.07] px-4 py-3.5 text-[13px] leading-relaxed text-site-ink">Your account is ready. Create your first workspace or open one you have been invited to.</div> : null}

      {summaries.length > 0 ? (
        <section aria-labelledby="workspace-list-title" className="space-y-4">
          <div className="flex items-end justify-between gap-4">
            <div><p className="font-mono text-[10px] uppercase tracking-[0.16em] text-site-faint">Workspace directory</p><h2 id="workspace-list-title" className="mt-2 text-[19px] font-semibold tracking-tight text-site-ink">Your workspaces</h2></div>
            <span className="text-[11px] text-site-faint">Select one to open its console</span>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {summaries.map((summary) => (
              <article key={summary.tenantId} className="group rounded-2xl border border-site-hair bg-site-panel/60 p-5 transition duration-200 hover:border-site-rule hover:bg-site-panel">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-site-accent/20 bg-site-accent/[0.08] text-[13px] font-semibold text-site-accent">{summary.name.slice(0, 2).toUpperCase()}</div>
                    <div className="min-w-0"><h3 className="truncate text-[15px] font-semibold text-site-ink">{summary.name}</h3><p className="mt-1 truncate text-[11px] capitalize text-site-faint">{summary.role.replace(/_/g, " ")}{summary.tenantStatus === "archived" ? " · archived" : ""}</p></div>
                  </div>
                  <Link href={`/workspaces/${summary.slug}`} className="shrink-0 rounded-lg border border-site-hair px-3 py-2 text-[11.5px] font-medium text-site-ink transition hover:border-site-accent/50 hover:text-site-accent">Open workspace ↗</Link>
                </div>
                <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-site-hair bg-site-hair sm:grid-cols-4">
                  {[
                    ["Members", summary.members],
                    ["Sites", summary.sites],
                    ["Service records", summary.subscribers],
                    ["Billable", summary.billableSubscribers],
                  ].map(([label, value]) => <div key={label} className="min-w-0 bg-site-ground/80 px-3 py-3"><dt className="truncate text-[10px] text-site-faint">{label}</dt><dd className="mt-1 text-[17px] font-semibold tabular-nums text-site-ink">{value}</dd></div>)}
                </dl>
                {summary.lastUsedAt ? <p className="mt-3 text-[10.5px] text-site-faint">Last used {new Date(summary.lastUsedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</p> : null}
              </article>
            ))}
          </div>
        </section>
      ) : (
        <section className="rounded-2xl border border-dashed border-site-rule bg-site-panel/30 px-6 py-8 text-center md:py-10">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-site-accent/20 bg-site-accent/[0.08] text-site-accent"><svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M4 19V5h16v14H4Z" /><path d="M8 9h8M8 13h5" /></svg></div>
          <h2 className="mt-4 text-[17px] font-semibold text-site-ink">Your first workspace starts here</h2>
          <p className="mx-auto mt-2 max-w-md text-[13px] leading-6 text-site-muted">Create the workspace for your ISP. Your team, sites, subscribers and billing will live inside it.</p>
        </section>
      )}

      <section id="create" className="scroll-mt-24 overflow-hidden rounded-2xl border border-site-hair bg-site-panel/50">
        <div className="flex flex-col gap-4 border-b border-site-hair px-5 py-5 md:flex-row md:items-center md:justify-between md:px-7">
          <div><p className="font-mono text-[10px] uppercase tracking-[0.16em] text-site-accent">{summaries.length > 0 ? "Add another workspace" : "Get started"}</p><h2 className="mt-2 text-[19px] font-semibold tracking-tight text-site-ink">Create a workspace</h2><p className="mt-1 max-w-2xl text-[12.5px] leading-6 text-site-muted">A separate operating space for one ISP, with its own network, subscribers, billing and team.</p></div>
          {selectedPlan ? <div className="rounded-xl border border-site-hair bg-site-ground/70 px-4 py-3 md:min-w-[210px]"><p className="text-[10px] text-site-faint">Selected Tenvik plan</p><p className="mt-1 text-[14px] font-semibold text-site-ink">{selectedPlan.name}</p><p className="mt-0.5 text-[11px] text-site-muted">{selectedPlan.includedSubscribers.toLocaleString("en-KE")} subscribers · 14-day trial</p></div> : null}
        </div>
        <div className="p-5 md:p-7">{selectedPlan ? <CreateWorkspaceForm phone={identity?.phone ?? null} planCode={selectedPlan.code} planVersion={selectedPlan.version} /> : <div className="max-w-md space-y-3"><p className="text-[13px] leading-6 text-site-muted">Choose a Tenvik plan before creating this workspace. Your selected plan and its 14-day trial will be attached to it.</p><Link href="/pricing" className="inline-flex items-center rounded-full bg-site-accent px-5 py-3 text-[13px] font-semibold text-site-ground transition hover:bg-[#5BEBB8]">View plans and choose one <span aria-hidden="true" className="ml-2">→</span></Link></div>}</div>
      </section>
    </div>
  );
}