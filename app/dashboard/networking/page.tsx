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
  description:
    "RADIUS, addressing, failover, the router estate and the traffic policy — what works today and what is being built",
};

/**
 * THE NETWORK DESK
 *
 * Every other screen in the console is about a customer or a shilling. This
 * one is about the pipe.
 *
 * It exists because the network work is scattered: RADIUS lives under
 * "MikroTik & RADIUS", addressing lives under "IP pools", the estate lives
 * under "Equipment", and the policy lives under "Usage & FUP". An operator
 * who has to know the navigation to find a feature will not find the feature.
 *
 * So this page is the network's own desk: one list, every area, each one
 * marked honestly as live, partial or planned, and each one saying where it
 * lives. A feature that is "partial" says what is missing, because a
 * roadmap that says everything is coming is a roadmap nobody reads.
 */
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

  const live = NETWORK_FEATURES.filter((f) => f.status === "live").length;
  const partial = NETWORK_FEATURES.filter((f) => f.status === "partial").length;
  const planned = NETWORK_FEATURES.filter((f) => f.status === "planned").length;

  return (
    <>
      <PageHeader
        title="The network desk"
        description="RADIUS, addressing, failover, the router estate and the traffic policy — what works today, and what is honestly still being built."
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

      {/* The state of the work, said plainly. */}
      <Card className="mb-4" title="What works today">
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            {
              badge: "active",
              tone: "Live",
              count: live,
              copy: "Wired to the database and in an operator's hands.",
            },
            {
              badge: "pending",
              tone: "Partial",
              count: partial,
              copy: "Real machinery, but not the whole job. Each one says what is missing.",
            },
            {
              badge: "drifted",
              tone: "Planned",
              count: planned,
              copy: "Specified, not built. No pretend buttons and no mock numbers.",
            },
          ].map((item) => (
            <div
              key={item.tone}
              className="rounded-panel border border-zinc-800 bg-zinc-900 p-4"
            >
              <Badge value={item.badge}>{item.tone}</Badge>
              <p className="mt-2 font-mono text-[26px] leading-none text-zinc-200 tabular">
                {item.count}
              </p>
              <p className="mt-2 text-[12.5px] leading-relaxed text-zinc-500">
                {item.copy}
              </p>
            </div>
          ))}
        </div>
      </Card>

      {/* The desk itself. */}
      <div className="grid gap-4 lg:grid-cols-2">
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
            {feature.mechanics ? (
              <div className="rounded-panel border border-zinc-800 bg-zinc-950 p-4">
                <p className="text-[11px] uppercase tracking-[0.14em] text-zinc-500">
                  How it works
                </p>
                <p className="mt-2 text-[13px] leading-relaxed text-zinc-400">
                  {feature.mechanics}
                </p>
              </div>
            ) : null}

            {feature.toLive ? (
              <div className="mt-3 rounded-panel border border-amber-300/20 bg-amber-300/[0.05] p-4">
                <p className="text-[11px] uppercase tracking-[0.14em] text-amber-500/80">
                  What is missing
                </p>
                <p className="mt-2 text-[13px] leading-relaxed text-zinc-400">
                  {feature.toLive}
                </p>
              </div>
            ) : null}

            {feature.caveat ? (
              <div className="mt-3 rounded-panel border border-zinc-800 bg-zinc-900 p-4">
                <p className="text-[11px] uppercase tracking-[0.14em] text-zinc-500">
                  Worth knowing
                </p>
                <p className="mt-2 text-[13px] leading-relaxed text-zinc-400">
                  {feature.caveat}
                </p>
              </div>
            ) : null}

            <div className="mt-4 flex items-center gap-4 border-t border-zinc-800 pt-3">
              {feature.href ? (
                <Link
                  href={feature.href}
                  className="text-[12.5px] font-medium text-emerald-400 transition-colors hover:text-emerald-400"
                >
                  Open {feature.name} →
                </Link>
              ) : (
                <span className="text-[12.5px] text-zinc-600">
                  No screen yet — this is a specification.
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
