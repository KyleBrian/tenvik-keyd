import { requireStaff } from "@/lib/auth";

import { withTenant } from "@/lib/db";
import { networkAnalytics, formatBytes } from "@/lib/analytics/network";
import { NETWORK_FEATURES } from "@/lib/console/features";
import { Card, PageHeader, Badge, StatStrip, EmptyState } from "@/components/ui";
import Link from "next/link";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "The network desk",
  description: "RADIUS, addressing, failover, the router estate and the traffic policy.",
};

export default async function NetworkingPage() {
  const session = await requireStaff("/dashboard/networking");

  const [routers, sites, net] = await Promise.all([
    withTenant(session.tenantId, (tx) =>
      tx.nasDevice.count({ where: { isActive: true } }),
    ),
    withTenant(session.tenantId, (tx) => tx.site.count()),
    networkAnalytics(session.tenantId, 30),
  ]);

  const totalBytes = net.byAccess.reduce((s, a) => s + a.value, 0);

  return (
    <>
      <PageHeader
        title="The network desk"
        description="RADIUS, addressing, failover, the router estate and the traffic policy."
      />

      <StatStrip
        className="mb-4"
        stats={[
          { label: "Routers", value: routers, hint: "Active on the network" },
          { label: "Sites", value: sites, hint: "Towns, estates, campuses" },
          {
            label: "Traffic",
            value: formatBytes(totalBytes),
            hint: "Last 30 days",
          },
          {
            label: "Sessions",
            value: net.totalSessions,
            hint: "Opened in 30 days",
          },
        ]}
      />

      <div className="grid gap-3 lg:grid-cols-2">
        {NETWORK_FEATURES.map((feature) => (
          <Card
            key={feature.id}
            title={feature.name}
            description={feature.summary}
            action={
              <Badge
                value={
                  feature.status === "live"
                    ? "active"
                    : feature.status === "partial"
                      ? "pending"
                      : "drifted"
                }
              >
                {feature.status === "live"
                  ? "Live"
                  : feature.status === "partial"
                    ? "Partial"
                    : "Planned"}
              </Badge>
            }
          >
            <div className="mt-3 flex items-center gap-4 border-t border-zinc-800 pt-3">
              {feature.href ? (
                <Link
                  href={feature.href}
                  className="text-[12.5px] font-medium text-emerald-400 transition-colors hover:text-emerald-400"
                >
                  Open {feature.name} →
                </Link>
              ) : (
                <span className="text-[12.5px] text-zinc-600">
                  No screen yet.
                </span>
              )}
            </div>
          </Card>
        ))}
      </div>

      <Card
        className="mt-4"
        title="What the network is doing right now"
        description="The last thirty days, as the platform saw it"
      >
        {totalBytes === 0 ? (
          <EmptyState message="No traffic has crossed the network in the last thirty days." />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {net.byAccess.map((entry) => (
              <div
                key={entry.label}
                className="rounded-panel border border-zinc-800 bg-zinc-900 p-4"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[13px] text-zinc-300">{entry.label}</span>
                  <span className="font-mono text-[15px] text-zinc-200 tabular">
                    {formatBytes(entry.value)}
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-zinc-800/70">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.max((entry.value / (totalBytes || 1)) * 100, 1.5)}%`,
                      backgroundColor: entry.color,
                    }}
                  />
                </div>
                <p className="mt-2 text-[12px] text-zinc-500">
                  {Math.round((entry.value / (totalBytes || 1)) * 100)}% of all traffic
                </p>
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}
