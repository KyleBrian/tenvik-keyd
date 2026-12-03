import { requireStaff } from "@/lib/auth";
import { listPlans } from "@/lib/data";
import { formatMoney } from "@/lib/analytics";
import { projectPlanToAttributes } from "@/lib/radius/provisioner";
import { DEFAULT_PLAN_DEFAULTS } from "@/lib/settings";
import { Card, Table, Badge, PageHeader, EmptyState } from "@/components/ui";
import { PlanCreateForm, PlanRowActions } from "@/components/plan-forms";

export const dynamic = "force-dynamic";

/**
 * The operator's packages.
 *
 * THE SHELF IS THEIRS
 *
 * There are no built-in packages. Each operator starts with an empty
 * catalogue and defines the products, prices and service limits they sell.
 *
 * So the shelf starts empty and the operator writes down what they
 * actually sell. The chart of accounts their ledger posts into is still
 * created for them, because that is structural; the packages are a
 * business decision and a business decision belongs to the business.
 *
 * THE PROFILE IS THE CONTRACT
 *
 * A plan becomes a profile on the router, and the subscribers on it
 * point at that profile. So a price change is one edit on the router
 * rather than a rewrite of every account on the box — and the operator
 * has to push it, because writing to hardware is a thing that can fail.
 */
export default async function PlansPage() {
  const session = await requireStaff("/dashboard/plans");
  const plans = await listPlans(session);

  return (
    <>
      <PageHeader
        title="Packages"
        description="What you sell, and the profile each one becomes on the router"
      />

      <Card
        className="mb-4"
        title="Your packages"
        description="Every package you sell, with the speed it is sold at"
      >
        {plans.length === 0 ? (
          <EmptyState message="No packages yet. Add the first one below — it has to exist before a subscriber can be put on it." />
        ) : (
          <Table
            headers={[
              "Package",
              "Price",
              "Speed down/up",
              "Fair-use allowance",
              "Hotspot validity",
              "Session / total time",
              "Devices",
              "Hard data",
              "Profile",
              "Subscribers",
              "Sold on",
              "Status",
              "",
            ]}
          >
            {plans.map((p) => {
              const attrs = projectPlanToAttributes(
                {
                  downloadKbps: p.downloadKbps,
                  uploadKbps: p.uploadKbps,
                  dataCapBytes: p.dataCapBytes,
                },
                p.radiusVendor as "mikrotik",
              );
              const rate = attrs.find(
                (a) => a.attribute === "Mikrotik-Rate-Limit",
              )?.value;

              return (
                <tr key={p.id}>
                  <td className="px-3 py-2">
                    <div className="text-zinc-200">{p.name}</div>
                    <div className="font-mono text-[10px] text-zinc-500">
                      {p.slug}
                    </div>
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-300">
                    {p.priceMinor === 0n ? "Free" : formatMoney(p.priceMinor)}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {p.downloadKbps
                      ? `${(p.downloadKbps / 1000).toFixed(0)}M/${(
                          (p.uploadKbps ?? 0) / 1000
                        ).toFixed(0)}M`
                      : "—"}
                    {rate && (
                      <div className="text-[10px] text-zinc-500">{rate}</div>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {p.dataCapBytes
                      ? `${Number(p.dataCapBytes / (1024n * 1024n * 1024n))} GB`
                      : "Unlimited"}
                    <div className="text-[10px] text-zinc-500">
                      {p.fairUseEnabled
                        ? `${p.fairUseAccess} · ${p.fairUseAction === "monitor_only" ? "monitor only" : "throttle"}`
                        : "enforcement off"}
                    </div>
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {p.isHotspot ? `${p.validityDays} days` : "—"}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {p.isHotspot
                      ? `${p.sessionTimeoutSeconds === 0 ? "unlimited" : Math.round(p.sessionTimeoutSeconds / 60) + "m"} / ${p.onlineTimeLimitSeconds === 0 ? "unlimited" : Math.round(p.onlineTimeLimitSeconds / 3600) + "h"}`
                      : "—"}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {p.isHotspot ? p.maxDevices : "—"}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {p.isHotspot && p.hotspotDataLimitBytes > 0n
                      ? `${Number(p.hotspotDataLimitBytes / (1024n * 1024n * 1024n))} GB`
                      : "—"}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {p.radiusGroup ?? (
                      <span className="text-rose-500">not set</span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {p._count.subscriptions}
                  </td>
                  <td className="px-3 py-2">
                    {p.isHotspot ? (
                      <Badge value="active">hotspot</Badge>
                    ) : (
                      <span className="text-[11px] text-zinc-500">fixed</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <Badge value={p.isActive ? "active" : "cancelled"}>
                      {p.isActive ? "on sale" : "withdrawn"}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    <details className="relative">
                      <summary className="cursor-pointer list-none text-[12px] text-emerald-400 hover:underline">
                        Edit
                      </summary>
                      <div className="mt-3 w-[min(34rem,80vw)] rounded-panel border border-zinc-800 bg-zinc-900 p-4">
                        <PlanRowActions
                          plan={{
                            id: p.id,
                            name: p.name,
                            description: p.description ?? "",
                            price: String(Number(p.priceMinor) / 100),
                            downloadKbps: p.downloadKbps,
                            uploadKbps: p.uploadKbps ?? 0,
                            dataCapGb: Number(
                              p.dataCapBytes / (1024n * 1024n * 1024n),
                            ),
                            fairUseEnabled: p.fairUseEnabled,
                            fairUseAccess: p.fairUseAccess,
                            fairUseAction: p.fairUseAction,
                            fairUseThrottleKbps: p.fairUseThrottleKbps,
                            sessionTimeoutMinutes: Math.round(p.sessionTimeoutSeconds / 60),
                            onlineTimeLimitHours: Math.round(p.onlineTimeLimitSeconds / 3600),
                            maxDevices: p.maxDevices,
                            hotspotDataLimitGb: Number(
                              p.hotspotDataLimitBytes / (1024n * 1024n * 1024n),
                            ),
                            validityDays: p.validityDays,
                            radiusGroup: p.radiusGroup,
                            isHotspot: p.isHotspot,
                            isActive: p.isActive,
                          }}
                        />
                      </div>
                    </details>
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      <Card
        title="Add a package"
        description="Name it, price it, and say what speed it is sold at"
      >
        <PlanCreateForm defaultValidityDays={DEFAULT_PLAN_DEFAULTS.defaultValidityDays} />
      </Card>

      <p className="mt-3 text-xs text-zinc-500">
        The profile is the binding contract between a package and the
        network: the subscribers on it point at that profile, and the
        router enforces the rate written there. Push it to the routers
        after you save it — a package that is saved but never reached the
        network is a package whose subscribers are still on the old speed.
      </p>
    </>
  );
}
