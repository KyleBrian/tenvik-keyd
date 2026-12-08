import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { listPlans } from "@/lib/data";
import { formatMoney } from "@/lib/analytics";
import { projectPlanToAttributes } from "@/lib/radius/provisioner";
import { DEFAULT_PLAN_DEFAULTS } from "@/lib/settings";
import {
  Badge,
  Card,
  EmptyState,
  PageHeader,
  SectionHeading,
  splitCurrency,
} from "@/components/ui";
import { PlanCreateForm, PlanRowActions } from "@/components/plan-forms";

export const dynamic = "force-dynamic";

const ACTION_LINK =
  "inline-flex items-center gap-1.5 rounded-panel bg-emerald-500 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-600";

export default async function PlansPage() {
  const session = await requireStaff("/dashboard/plans");
  const plans = await listPlans(session);

  return (
    <>
      <PageHeader
        eyebrow="PRODUCTS"
        title="Service catalogue"
        description="What you sell, and the network profile behind it."
        action={
          <Link href="#create-package" className={ACTION_LINK}>
            <span aria-hidden className="text-base leading-none">
              +
            </span>
            New package
          </Link>
        }
      />

      <section className="mb-8">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-zinc-800 pb-3">
          <SectionHeading>Packages</SectionHeading>
          <span className="text-[12px] text-zinc-500">
            {plans.length} configured
          </span>
        </div>

        {plans.length === 0 ? (
          <div className="rounded-panel border border-dashed border-zinc-800 bg-zinc-900/40">
            <EmptyState
              message="No packages yet."
              action={
                <Link href="#create-package" className={ACTION_LINK}>
                  Create the first one
                </Link>
              }
            />
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {plans.map((p) => {
              const attrs = projectPlanToAttributes(
                {
                  downloadKbps: p.downloadKbps,
                  uploadKbps: p.uploadKbps,
                  dataCapBytes: p.dataCapBytes,
                },
                p.radiusVendor as "mikrotik",
              );
              const rate = attrs.find((a) => a.attribute === "Mikrotik-Rate-Limit")?.value;
              const down = p.downloadKbps ? `${(p.downloadKbps / 1000).toFixed(0)} Mbps` : "Unspecified";
              const up = p.uploadKbps ? `${(p.uploadKbps / 1000).toFixed(0)} Mbps` : "Unspecified";

              return (
                <article
                  key={p.id}
                  className="relative flex min-w-0 flex-col overflow-hidden rounded-panel border border-zinc-800 bg-zinc-900"
                >
                  <span
                    aria-hidden
                    className={`absolute inset-x-0 top-0 h-px ${
                      p.isActive ? "bg-emerald-400/60" : "bg-zinc-700"
                    }`}
                  />
                  <div className="p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[10px] font-semibold uppercase tracking-[.16em] text-zinc-500">
                          {p.isHotspot ? "Hotspot" : "Fixed service"}
                        </div>
                        <h3 className="mt-1.5 truncate text-[16px] font-semibold leading-tight tracking-[-0.01em] text-zinc-50">
                          {p.name}
                        </h3>
                        <div className="mt-1 truncate font-mono text-[11px] text-zinc-500">
                          {p.slug}
                        </div>
                      </div>
                      <Badge value={p.isActive ? "active" : "cancelled"}>
                        {p.isActive ? "On sale" : "Withdrawn"}
                      </Badge>
                    </div>

                    <div className="mt-5 flex items-end justify-between gap-3 border-b border-zinc-800 pb-4">
                      <div className="min-w-0">
                        <div className="text-[11px] text-zinc-500">Price</div>
                        <div className="mt-1 flex items-baseline gap-1.5 font-mono text-[22px] leading-none tracking-[-0.02em] text-zinc-100 tabular">
                          {p.priceMinor === 0n ? "Free" : splitCurrency(formatMoney(p.priceMinor))}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-[11px] text-zinc-500">Subscribers</div>
                        <div className="mt-1 font-mono text-[15px] leading-none text-zinc-200 tabular">
                          {p._count.subscriptions}
                        </div>
                      </div>
                    </div>

                    <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
                      <Field label="Download" value={down} />
                      <Field label="Upload" value={up} />
                      <Field
                        label="Data allowance"
                        value={
                          p.dataCapBytes
                            ? `${Number(p.dataCapBytes / (1024n * 1024n * 1024n))} GB`
                            : "Unlimited"
                        }
                      />
                      <Field
                        label={p.isHotspot ? "Validity" : "Access type"}
                        value={p.isHotspot ? `${p.validityDays} days` : "Fixed service"}
                      />
                    </dl>

                    <div className="mt-4 space-y-1 border-t border-zinc-800 pt-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-[11px] text-zinc-500">Router profile</span>
                        <span className="truncate font-mono text-[11.5px] text-zinc-300">
                          {p.radiusGroup ?? "Not set"}
                        </span>
                      </div>
                      {rate ? (
                        <div className="truncate font-mono text-[10.5px] text-zinc-500">
                          {rate}
                        </div>
                      ) : null}
                      <div className="flex items-center justify-between gap-3 text-[11px] text-zinc-500">
                        <span>
                          {p.fairUseEnabled
                            ? `Fair use · ${p.fairUseAction === "monitor_only" ? "monitor" : "throttle"}`
                            : "Fair use off"}
                        </span>
                        {p.isHotspot ? (
                          <span>
                            {p.maxDevices} device{p.maxDevices === 1 ? "" : "s"}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <details className="group/edit mt-4 border-t border-zinc-800 pt-3">
                      <summary className="flex cursor-pointer list-none items-center justify-between text-[12.5px] font-medium text-zinc-400 transition-colors hover:text-zinc-100">
                        Edit package
                        <span aria-hidden className="transition group-open/edit:rotate-180">
                          ⌄
                        </span>
                      </summary>
                      <div className="mt-3 rounded-panel border border-zinc-800 bg-zinc-950 p-3">
                        <PlanRowActions
                          plan={{
                            id: p.id,
                            name: p.name,
                            description: p.description ?? "",
                            price: String(Number(p.priceMinor) / 100),
                            downloadKbps: p.downloadKbps,
                            uploadKbps: p.uploadKbps ?? 0,
                            dataCapGb: Number(p.dataCapBytes / (1024n * 1024n * 1024n)),
                            fairUseEnabled: p.fairUseEnabled,
                            fairUseAccess: p.fairUseAccess,
                            fairUseAction: p.fairUseAction,
                            fairUseThrottleKbps: p.fairUseThrottleKbps,
                            sessionTimeoutMinutes: Math.round(p.sessionTimeoutSeconds / 60),
                            onlineTimeLimitHours: Math.round(p.onlineTimeLimitSeconds / 3600),
                            maxDevices: p.maxDevices,
                            hotspotDataLimitGb: Number(p.hotspotDataLimitBytes) / 1024 ** 3,
                            validityDays: p.validityDays,
                            radiusGroup: p.radiusGroup,
                            isHotspot: p.isHotspot,
                            isActive: p.isActive,
                          }}
                        />
                      </div>
                    </details>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <div id="create-package" className="scroll-mt-24">
        <Card
          title="Create a package"
          description="Price, speed and fair-use policy."
          bodyClassName="pt-4"
        >
          <PlanCreateForm defaultValidityDays={DEFAULT_PLAN_DEFAULTS.defaultValidityDays} />
        </Card>
      </div>
    </>
  );
}

/** A label and its figure, on the package card. */
function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-zinc-500">{label}</dt>
      <dd className="mt-0.5 truncate text-[13px] font-medium text-zinc-200">{value}</dd>
    </div>
  );
}
