import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { can } from "@/lib/routes";
import { listNasDevices } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { NetworkConsole } from "@/components/network-console";
import { DeviceDiscoveryCard } from "@/components/device-discovery";
import { NetworkConnectors } from "@/components/network-connectors";
import { RemoteRouterChecks } from "@/components/remote-router-checks";
import { CheckCircleIcon } from "@/components/icons";

export const dynamic = "force-dynamic";

/**
 * The network.
 *
 * A place, three steps, and what has happened: site, router, connector.
 * The page shows where the operator is in that path and gives one control
 * that moves them forward. Everything else — the router console, the
 * connector card, the read-only checks — sits under it and stays quiet
 * until it is needed.
 */
export default async function NetworkPage() {
  const session = await requireStaff("/dashboard/network");
  const [devices, sites, connector] = await Promise.all([
    listNasDevices(session),
    withTenant(session.tenantId, (tx) =>
      tx.site.findMany({
        where: { isActive: true },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
    ),
    withTenant(session.tenantId, (tx) =>
      tx.networkConnector.findFirst({
        where: { revokedAt: null },
        orderBy: [{ lastSeenAt: "desc" }],
        select: { name: true, lastSeenAt: true, status: true },
      }),
    ),
  ]);

  const tenant = await withTenant(session.tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: session.tenantId },
      select: { radiusServerIp: true },
    }),
  );

  const connectorOnline = Boolean(
    connector?.lastSeenAt &&
      Date.now() - connector.lastSeenAt.getTime() <= 2 * 60 * 1000,
  );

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
    {
      label: "A connector",
      detail: connectorOnline
        ? (connector?.name ?? "Online")
        : devices.length === 0
          ? "After the router"
          : "Set up the Windows connector",
      done: connectorOnline,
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
              href="/dashboard/settings"
              className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
            >
              Settings
            </Link>
          </div>
        }
      />

      {/* Where you are. Three ticks, no prose. */}
      <section className="mb-4 overflow-hidden rounded-panel border border-zinc-800 bg-zinc-900">
        <div className="grid sm:grid-cols-3">
          {steps.map((step, index) => (
            <div
              key={step.label}
              className={`flex items-start gap-3 border-zinc-800 px-4 py-3.5 ${
                index > 0 ? "border-t sm:border-l sm:border-t-0" : ""
              }`}
            >
              <span
                className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[11px] font-medium ${
                  step.done
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                    : "border-zinc-700 text-zinc-500"
                }`}
              >
                {step.done ? <CheckCircleIcon className="h-4 w-4" /> : index + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-[13px] font-medium text-zinc-100">
                  {step.label}
                </span>
                <span className="mt-0.5 block truncate text-[11.5px] text-zinc-500">
                  {step.detail}
                </span>
              </span>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-3 border-t border-zinc-800 px-4 py-2">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all"
              style={{ width: `${(done / steps.length) * 100}%` }}
            />
          </div>
          <span className="text-[11px] text-zinc-500">
            {done} of {steps.length}
          </span>
        </div>
      </section>

      <div className="mb-4">
        <DeviceDiscoveryCard canManageNetwork={can(session.role, "manageNetwork")} />
      </div>

      <NetworkConsole
        devices={devices.map((d) => ({
          ...d,
          lastVerifiedAt: d.lastVerifiedAt
            ? d.lastVerifiedAt.toISOString()
            : null,
        }))}
        tenantRadiusServerIp={tenant?.radiusServerIp ?? null}
      />

      <div className="mt-4">
        <NetworkConnectors
          sites={sites}
          routers={devices.map((device) => ({
            id: device.id,
            siteId: device.siteId,
            name: device.name,
            nasName: device.nasName,
          }))}
          canManage={can(session.role, "manageNetwork")}
        />
      </div>

      <section className="mt-4 rounded-panel border border-zinc-800 bg-zinc-900 p-4">
        <div className="mb-3">
          <h2 className="text-[13px] font-medium text-zinc-100">Read-only checks</h2>
          <p className="mt-0.5 text-[11.5px] text-zinc-500">
            Run a read on a router through the connector. Nothing is changed.
          </p>
        </div>
        <RemoteRouterChecks
          routers={devices.map((device) => ({
            id: device.id,
            name: device.name,
            nasName: device.nasName,
          }))}
          canManage={can(session.role, "manageNetwork")}
        />
      </section>
    </>
  );
}
