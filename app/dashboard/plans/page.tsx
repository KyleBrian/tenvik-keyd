import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { listPlans } from "@/lib/data";
import { formatMoney } from "@/lib/analytics";
import { projectPlanToAttributes } from "@/lib/radius/provisioner";
import { DEFAULT_PLAN_DEFAULTS } from "@/lib/settings";
import { Badge, PageHeader } from "@/components/ui";
import { PlanCreateForm, PlanRowActions } from "@/components/plan-forms";

export const dynamic = "force-dynamic";

export default async function PlansPage() {
  const session = await requireStaff("/dashboard/plans");
  const plans = await listPlans(session);

  return (
    <>
      <PageHeader
        eyebrow="CUSTOMER PRODUCTS / CATALOGUE"
        title="Service catalogue"
        description="Define the services you sell, the network profile behind each one, and where each package is available."
        action={
          <Link href="#create-package" className="inline-flex items-center gap-2 rounded-xl bg-[#b7f36b] px-4 py-2.5 text-[13px] font-semibold text-[#122018] transition hover:bg-[#c8fa88]">
            <span className="text-base leading-none">＋</span> Create package
          </Link>
        }
      />

      <section className="mb-8">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[.18em] text-[#8fa096]">PUBLISHED OFFERINGS</div>
            <h2 className="mt-1 text-lg font-semibold text-[#edf4ee]">Your packages</h2>
          </div>
          <div className="text-xs text-[#839188]">{plans.length} package{plans.length === 1 ? "" : "s"} configured</div>
        </div>

        {plans.length === 0 ? (
          <div className="rounded-[22px] border border-dashed border-white/[.16] bg-white/[.025] px-6 py-14 text-center">
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-[#b7f36b]/20 bg-[#b7f36b]/[.08] text-2xl text-[#b7f36b]">＋</div>
            <h3 className="mt-4 text-base font-semibold text-[#edf4ee]">Your catalogue starts here</h3>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#91a097]">Create the first package your ISP actually sells. Tenvik does not prefill your catalogue with trial or demonstration plans.</p>
            <a href="#create-package" className="mt-5 inline-flex rounded-xl bg-[#b7f36b] px-4 py-2.5 text-sm font-semibold text-[#122018]">Create your first package</a>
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
                <article key={p.id} className="group relative overflow-hidden rounded-[20px] border border-white/[.10] bg-[#111a17] transition duration-200 hover:-translate-y-0.5 hover:border-[#b7f36b]/30 hover:bg-[#141f1a]">
                  <div className={`absolute inset-x-0 top-0 h-[2px] ${p.isActive ? "bg-[#b7f36b]/80" : "bg-white/15"}`} />
                  <div className="p-5 sm:p-6">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#829389]">{p.isHotspot ? "HOTSPOT PACKAGE" : "FIXED SERVICE"}</div>
                        <h3 className="mt-2 truncate text-lg font-semibold tracking-[-.02em] text-[#f0f5f0]">{p.name}</h3>
                        <div className="mt-1 truncate font-mono text-[10px] text-[#718178]">{p.slug}</div>
                      </div>
                      <Badge value={p.isActive ? "active" : "cancelled"}>{p.isActive ? "On sale" : "Withdrawn"}</Badge>
                    </div>

                    <div className="mt-6 flex items-end justify-between gap-3 border-b border-white/[.08] pb-5">
                      <div>
                        <div className="text-[10px] uppercase tracking-[.15em] text-[#829389]">Selling price</div>
                        <div className="mt-1 text-[29px] font-semibold leading-none tracking-[-.04em] text-[#f0f5f0]">{p.priceMinor === 0n ? "Free" : formatMoney(p.priceMinor)}</div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] uppercase tracking-[.15em] text-[#829389]">Subscribers</div>
                        <div className="mt-1 text-xl font-semibold tabular text-[#dce8df]">{p._count.subscriptions}</div>
                      </div>
                    </div>

                    <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5">
                      <div>
                        <div className="text-[10px] uppercase tracking-[.13em] text-[#77877e]">Download</div>
                        <div className="mt-1 text-sm font-medium text-[#dce8df]">{down}</div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-[.13em] text-[#77877e]">Upload</div>
                        <div className="mt-1 text-sm font-medium text-[#dce8df]">{up}</div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-[.13em] text-[#77877e]">Data allowance</div>
                        <div className="mt-1 text-sm font-medium text-[#dce8df]">{p.dataCapBytes ? `${Number(p.dataCapBytes / (1024n * 1024n * 1024n))} GB` : "Unlimited"}</div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-[.13em] text-[#77877e]">{p.isHotspot ? "Validity" : "Access type"}</div>
                        <div className="mt-1 text-sm font-medium text-[#dce8df]">{p.isHotspot ? `${p.validityDays} days` : "Fixed service"}</div>
                      </div>
                    </div>

                    <div className="mt-5 rounded-xl bg-black/20 px-3.5 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-[10px] uppercase tracking-[.13em] text-[#77877e]">Router profile</span>
                        <span className="truncate text-xs font-medium text-[#c4d4c9]">{p.radiusGroup ?? "Not configured"}</span>
                      </div>
                      {rate && <div className="mt-1 text-[10px] font-mono text-[#83968a]">{rate}</div>}
                      <div className="mt-2 flex items-center justify-between gap-3 text-[10px] text-[#839188]">
                        <span>{p.fairUseEnabled ? `Fair use · ${p.fairUseAction === "monitor_only" ? "monitor only" : "throttle"}` : "Fair-use enforcement off"}</span>
                        {p.isHotspot && <span>{p.maxDevices} device{p.maxDevices === 1 ? "" : "s"}</span>}
                      </div>
                    </div>

                    <details className="group/edit mt-5 border-t border-white/[.08] pt-4">
                      <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-semibold text-[#b7f36b]">
                        Edit package <span className="transition group-open/edit:rotate-180">⌄</span>
                      </summary>
                      <div className="mt-4 rounded-xl border border-white/[.09] bg-[#0c1310] p-4">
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
                            hotspotDataLimitGb: Number(p.hotspotDataLimitBytes) / (1024 ** 3),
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

      <section id="create-package" className="scroll-mt-24 overflow-hidden rounded-[22px] border border-white/[.10] bg-[#111a17]">
        <div className="border-b border-white/[.08] px-5 py-5 sm:px-7">
          <div className="text-[10px] font-semibold uppercase tracking-[.18em] text-[#b7f36b]">BUILD YOUR OFFERING</div>
          <h2 className="mt-2 text-xl font-semibold text-[#f0f5f0]">Create a package</h2>
          <p className="mt-1 text-sm text-[#91a097]">Set the commercial price and the exact service limits customers receive.</p>
        </div>
        <div className="p-5 sm:p-7">
          <PlanCreateForm defaultValidityDays={DEFAULT_PLAN_DEFAULTS.defaultValidityDays} />
        </div>
      </section>

      <p className="mt-5 max-w-4xl text-xs leading-5 text-[#7f9086]">
        A package is not live on the network merely because it is saved. Its router profile must be pushed and verified before subscribers can receive the new speed and policy.
      </p>
    </>
  );
}
