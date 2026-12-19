import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { listPlans } from "@/lib/data";
import { formatMoney } from "@/lib/analytics";
import { DEFAULT_PLAN_DEFAULTS } from "@/lib/settings";
import { priceForSalesChannel } from "@/lib/plans/pricing";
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
        description="The services you offer, how customers buy them, and where they can connect."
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
              const down = p.downloadKbps ? (p.downloadKbps / 1000).toFixed(0) + " Mbps" : "Unspecified";
              const up = p.uploadKbps ? (p.uploadKbps / 1000).toFixed(0) + " Mbps" : "Unspecified";
              const sales = [
                ...(p.recurringEnabled ? ["Recurring"] : []),
                ...(p.prepaidEnabled ? ["Prepaid"] : []),
              ].join(" · ");
              const access = [
                ...(p.supportsPppoe ? ["PPPoE"] : []),
                ...(p.supportsHotspot ? ["HotSpot"] : []),
              ].join(" · ");
              const displayedPriceMinor = p.recurringEnabled
                ? p.priceMinor
                : priceForSalesChannel(p, "prepaid");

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
                          {sales || "Not available for sale"}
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
                        <div className="text-[11px] text-zinc-500">{p.recurringEnabled ? "Monthly price" : "Prepaid price"}</div>
                        <div className="mt-1 flex items-baseline gap-1.5 font-mono text-[22px] leading-none tracking-[-0.02em] text-zinc-100 tabular">
                          {displayedPriceMinor === 0n ? "Free" : splitCurrency(formatMoney(displayedPriceMinor))}
                        </div>
                        {p.recurringEnabled && p.prepaidEnabled ? (
                          <div className="mt-1 text-[10px] text-zinc-500">
                            Prepaid: {p.prepaidPriceMinor === null
                              ? "Same as monthly"
                              : splitCurrency(formatMoney(p.prepaidPriceMinor))}
                          </div>
                        ) : null}
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-[11px] text-zinc-500">Subscribers</div>
                        <div className="mt-1 font-mono text-[15px] leading-none text-zinc-200 tabular">
                          {p._count.subscriptions}
                        </div>
                        <div className="mt-1 text-[10px] text-zinc-500">
                          {p._count.vouchers} vouchers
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
                      <Field label="Portal" value={p.isHotspot ? "Published" : "Not published"} />
                      <Field label="Access" value={access || "—"} />
                      {p.prepaidEnabled && p.supportsHotspot ? (
                        <Field label="HotSpot validity" value={p.validityDays + " days"} />
                      ) : null}
                    </dl>

                    <div className="mt-4 flex items-center justify-between gap-3 border-t border-zinc-800 pt-3 text-[11px] text-zinc-500">
                      <span>Fair-use allowance · ISP policy</span>
                      {p.supportsHotspot ? (
                        <span>{p.maxDevices} device{p.maxDevices === 1 ? "" : "s"}</span>
                      ) : null}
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
                            prepaidPrice: p.prepaidPriceMinor === null ? "" : String(Number(p.prepaidPriceMinor) / 100),
                            downloadKbps: p.downloadKbps,
                            uploadKbps: p.uploadKbps ?? 0,
                            dataCapGb: Number(p.dataCapBytes / (1024n * 1024n * 1024n)),
                            validityDays: p.validityDays,
                            maxDevices: p.maxDevices,
                            recurringEnabled: p.recurringEnabled,
                            prepaidEnabled: p.prepaidEnabled,
                            supportsPppoe: p.supportsPppoe,
                            supportsHotspot: p.supportsHotspot,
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
          description="Define the offer and the service. Tenvik handles network identity and ISP policy."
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
