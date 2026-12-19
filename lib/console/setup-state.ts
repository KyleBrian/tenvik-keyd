/**
 * One answer to "how far has this organisation got".
 *
 * The setup page, the floating guide and the API all read this, so they
 * cannot disagree. Before this there were three evaluators — the setup
 * page, a five-step card on the dashboard, and the dock — each counting
 * things slightly differently.
 *
 * A step is done when the platform OBSERVED the thing, not when the
 * operator submitted a form:
 *
 *   router    a connector has reported in, and it is bound to a router
 *   customer  a package exists and somebody is on it
 *   money     live M-Pesa credentials, or the operator said they will
 *             record payments by hand
 *
 * Recency is deliberately not a gate. A connector that has been quiet for
 * an hour is stale, not missing; it is shown as a fact ("last seen 46m
 * ago") instead of resetting the run and telling an operator who finished
 * yesterday that they have not started.
 */

import { withTenant } from "@/lib/db";
import { CONNECTOR_FRESHNESS_MS } from "@/lib/network/connector/presence";
import { readMpesaSettings } from "@/lib/mpesa-settings";
import { readSettings, saveSettings } from "@/lib/settings";

export const SETUP_SECTION = "setup" as const;

export type SetupAct = "router" | "pppoe" | "hotspot" | "money" | "done";

export interface SetupEvidence {
  organisationName: string | null;
  sites: number;
  routers: number;
  connectorOnline: boolean;
  connectorName: string | null;
  connectorLastSeenAt: string | null;
  provisioned: number;
  failed: number;
  plans: number;
  customers: number;
  activeSubscriptions: number;
  pppoeSubscriptions: number;
  hotspotSubscriptions: number;
  mpesaLive: boolean;
  mpesaSandbox: boolean;
}

export interface SetupStep {
  key: SetupAct;
  title: string;
  detail: string;
  href: string;
  done: boolean;
  optional?: boolean;
}

export interface SetupState {
  act: SetupAct;
  steps: SetupStep[];
  done: number;
  total: number;
  evidence: SetupEvidence;
  completedAt: string | null;
}

export async function readSetupState(tenantId: string): Promise<SetupState> {
  const now = new Date();
  const onlineSince = new Date(now.getTime() - CONNECTOR_FRESHNESS_MS);

  const [tenant, counts, mpesa, section] = await Promise.all([
    withTenant(tenantId, (tx) =>
      tx.tenant.findUnique({
        where: { id: tenantId },
        select: { name: true },
      }),
    ),
    withTenant(tenantId, async (tx) => {
      const [
        sites,
        routers,
        onlineConnectors,
        provisioned,
        failed,
        plans,
        customers,
        activeSubscriptions,
        pppoeSubscriptions,
        hotspotSubscriptions,
      ] = await Promise.all([
        tx.site.count({ where: { isActive: true } }),
        tx.nasDevice.count({ where: { isActive: true } }),
        tx.networkConnector.findMany({
          where: {
            status: "online",
            revokedAt: null,
            tokenExpiresAt: { gt: now },
            lastSeenAt: { gte: onlineSince },
          },
          select: { name: true, lastSeenAt: true },
          orderBy: { lastSeenAt: "desc" },
          take: 1,
        }),
        tx.radiusProvision.count({ where: { state: "applied" } }),
        tx.radiusProvision.count({ where: { state: "failed" } }),
        tx.plan.count({ where: { isActive: true } }),
        tx.customer.count(),
        tx.subscription.count({ where: { status: "active" } }),
        tx.subscription.count({
          where: { status: "active", accessType: "pppoe" },
        }),
        tx.subscription.count({
          where: { status: "active", accessType: "hotspot" },
        }),
      ]);

      return {
        sites,
        routers,
        connector: onlineConnectors[0] ?? null,
        provisioned,
        failed,
        plans,
        customers,
        activeSubscriptions,
        pppoeSubscriptions,
        hotspotSubscriptions,
      };
    }),
    readMpesaSettings(tenantId),
    readSettings(tenantId, SETUP_SECTION),
  ]);

  const stored = section as {
    completedAt?: string | null;
    mpesaSkipped?: boolean;
    pppoeSkipped?: boolean;
    hotspotSkipped?: boolean;
  };

  const mpesaLive = Boolean(
    mpesa.environment === "production" &&
      mpesa.paybill.trim() &&
      mpesa.consumerKey.trim() &&
      mpesa.hasConsumerSecret &&
      mpesa.hasPasskey,
  );

  const routerDone = counts.routers > 0 && counts.connector !== null;
  const pppoeDone =
    counts.pppoeSubscriptions > 0 || stored.pppoeSkipped === true;
  const hotspotDone =
    counts.hotspotSubscriptions > 0 || stored.hotspotSkipped === true;
  const moneyDone = mpesaLive || stored.mpesaSkipped === true;

  const evidence: SetupEvidence = {
    organisationName: tenant?.name ?? null,
    sites: counts.sites,
    routers: counts.routers,
    connectorOnline: counts.connector !== null,
    connectorName: counts.connector?.name ?? null,
    connectorLastSeenAt: counts.connector?.lastSeenAt
      ? counts.connector.lastSeenAt.toISOString()
      : null,
    provisioned: counts.provisioned,
    failed: counts.failed,
    plans: counts.plans,
    customers: counts.customers,
    activeSubscriptions: counts.activeSubscriptions,
    pppoeSubscriptions: counts.pppoeSubscriptions,
    hotspotSubscriptions: counts.hotspotSubscriptions,
    mpesaLive,
    mpesaSandbox: mpesa.environment === "sandbox",
  };

  const steps: SetupStep[] = [
    {
      key: "router",
      title: "Connect your router",
      detail: routerDone
        ? `${counts.connector?.name ?? "Connector"} is online`
        : counts.routers > 0
          ? "Router registered, no connector reporting"
          : "No router yet",
      href: "/dashboard/network",
      done: routerDone,
    },
    {
      key: "pppoe",
      title: "PPPoE accounts",
      detail: pppoeDone
        ? `${counts.pppoeSubscriptions} active`
        : counts.plans > 0
          ? "Package ready, nobody on it"
          : "No package yet",
      href: "/dashboard/subscribers/new",
      done: pppoeDone,
      optional: true,
    },
    {
      key: "hotspot",
      title: "Hotspot portal",
      detail: hotspotDone
        ? `${counts.hotspotSubscriptions} active`
        : "Not configured",
      href: "/dashboard/hotspot",
      done: hotspotDone,
      optional: true,
    },
    {
      key: "money",
      title: "Take M-Pesa",
      detail: moneyDone
        ? mpesaLive
          ? "Live credentials saved"
          : "Recording payments by hand"
        : "Not configured",
      href: "/dashboard/settings",
      done: moneyDone,
      optional: true,
    },
  ];

  const next = steps.find((step) => !step.done);
  const required = steps.filter((step) => !step.optional);

  return {
    act: next ? (next.key as SetupAct) : "done",
    steps,
    done: required.filter((step) => step.done).length,
    total: required.length,
    evidence,
    completedAt: stored.completedAt ?? null,
  };
}

/** The operator said they will record payments by hand. */
export async function skipMpesaInSetup(tenantId: string): Promise<void> {
  await saveSettings(tenantId, SETUP_SECTION, { mpesaSkipped: true });
}

/** The operator said they will not use PPPoE. */
export async function skipPppoeInSetup(tenantId: string): Promise<void> {
  await saveSettings(tenantId, SETUP_SECTION, { pppoeSkipped: true });
}

/** The operator said they will not use the hotspot portal. */
export async function skipHotspotInSetup(tenantId: string): Promise<void> {
  await saveSettings(tenantId, SETUP_SECTION, { hotspotSkipped: true });
}

/** The run is over: record when, so the dock stops asking. */
export async function completeSetup(tenantId: string): Promise<void> {
  await saveSettings(tenantId, SETUP_SECTION, {
    completedAt: new Date().toISOString(),
  });
}
