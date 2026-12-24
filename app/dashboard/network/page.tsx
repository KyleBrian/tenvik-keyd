import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { can } from "@/lib/routes";
import { listNasDevices } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { PanelProblem } from "@/components/panel-status";
import { loadTogether } from "@/lib/safe-load";


import { RouterHealthCard } from "@/components/router-health-card";

import { CheckCircleIcon } from "@/components/icons";

export const dynamic = "force-dynamic";

/**
 * The network.
 *
 * A place, two steps, and the equipment: site, router. The page shows
 * where the operator is in that path and gives one control that moves
 * them forward. Everything below is a row on the page, not a box —
 * a collector, a found device, an adopted router all read as lines in
 * one list.
 */
export default async function NetworkPage() {
  const session = await requireStaff("/dashboard/network");
  const loaded = await loadTogether([
    listNasDevices(session),
    withTenant(session.tenantId, (tx) =>
      tx.site.findMany({
        where: { isActive: true },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
    ),
  ] as const);

  if (!loaded.ok) {
    return (
      <>
        <PageHeader
          title="Network"
          description="Your routers, what Tenvik can write into them, and the checks that prove it."
        />
        <PanelProblem label="Network" />
      </>
    );
  }

  const [devices, sites] = loaded.value;

  const steps = [
    {
      label: "A site",
      detail:
        sites.length === 0
          ? "Where the router sits"
          : `${sites.length} ${sites.length === 1 ? "site" : "sites"}`,
      done: sites.length > 0,
    },
    {
      label: "A router",
      detail:
        devices.length === 0
          ? "Found and adopted"
          : `${devices.length} ${devices.length === 1 ? "router" : "routers"}`,
      done: devices.length > 0,
    },
  ];

  const done = steps.filter((step) => step.done).length;

  return (
    <>
      <PageHeader
        title={devices.length === 0 ? "Connect a router" : "Network"}
        description={
          devices.length === 0
            ? "Find the MikroTik, adopt it, and you are ready for subscribers."
            : "Your routers, what Tenvik can write into them, and the checks that prove it."
        }
        action={
          <div className="flex items-center gap-3">
            <Link
              href="/dashboard/sites/manage"
              className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
            >
              Sites
            </Link>
            <Link
              href="/dashboard/network/routers"
              className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
            >
              Manage routers
            </Link>
          </div>
        }
      />

      {/* Where you are. One row, two ticks, no boxes. */}
      <section className="mb-6 border-t border-zinc-800 pt-4">
        <div className="flex flex-wrap items-center gap-x-8 gap-y-2">
          {steps.map((step, index) => (
            <div key={step.label} className="flex items-baseline gap-3">
              <span
                className={`grid h-5 w-5 shrink-0 translate-y-0.5 place-items-center rounded-full border text-[10px] font-medium ${
                  step.done
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                    : "border-zinc-700 text-zinc-500"
                }`}
              >
                {step.done ? <CheckCircleIcon className="h-3.5 w-3.5" /> : index + 1}
              </span>
              <span className="text-[13px] font-medium text-zinc-100">
                {step.label}
              </span>
              <span className="text-[12px] text-zinc-500">{step.detail}</span>
            </div>
          ))}
          <span className="ml-auto text-[11.5px] text-zinc-500">
            {done} of {steps.length} done
          </span>
        </div>
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-zinc-800">
          <div
            className="h-full rounded-full bg-emerald-500 transition-all"
            style={{ width: `${(done / steps.length) * 100}%` }}
          />
        </div>
      </section>

      <RouterHealthCard />

    </>
  );
}
