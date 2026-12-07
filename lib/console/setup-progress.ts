/**
 * How far an organisation has got through setup.
 *
 * The setup page spells each step out in full. This is the same state in
 * the smallest form that can follow an operator around: a title, one line
 * of detail, and whether it is done.
 *
 * The four core steps are the ones that have to be true before the
 * platform can carry a real customer. M-Pesa is listed and marked
 * optional, because an operator can record payments by hand and should
 * not be told their platform is unfinished because of a payment account
 * they have not opened yet.
 */

import { withTenant } from "@/lib/db";
import { readMpesaSettings } from "@/lib/mpesa-settings";

export interface SetupStep {
  key: string;
  title: string;
  detail: string;
  href: string;
  done: boolean;
  optional?: boolean;
}

export interface SetupProgress {
  steps: SetupStep[];
  done: number;
  total: number;
}

export async function readSetupProgress(
  tenantId: string,
): Promise<SetupProgress> {
  const now = new Date();
  const onlineSince = new Date(now.getTime() - 2 * 60 * 1000);

  const [tenant, counts, mpesa] = await Promise.all([
    withTenant(tenantId, (tx) =>
      tx.tenant.findUnique({
        where: { id: tenantId },
        select: { name: true },
      }),
    ),
    withTenant(tenantId, async (tx) => {
      const [sites, routers, connectors, plans, customers, activeSubscriptions] =
        await Promise.all([
          tx.site.count({ where: { isActive: true } }),
          tx.nasDevice.count({ where: { isActive: true } }),
          tx.networkConnector.count({
            where: {
              status: "online",
              revokedAt: null,
              tokenExpiresAt: { gt: now },
              lastSeenAt: { gte: onlineSince },
            },
          }),
          tx.plan.count({ where: { isActive: true } }),
          tx.customer.count(),
          tx.subscription.count({ where: { status: "active" } }),
        ]);

      return { sites, routers, connectors, plans, customers, activeSubscriptions };
    }),
    readMpesaSettings(tenantId),
  ]);

  const organisationDone = Boolean(tenant?.name.trim());
  const networkDone =
    counts.sites > 0 && counts.routers > 0 && counts.connectors > 0;
  const planDone = counts.plans > 0;
  const subscriberDone =
    counts.customers > 0 && counts.activeSubscriptions > 0;
  const mpesaDone = Boolean(
    mpesa.environment === "production" &&
      mpesa.paybill.trim() &&
      mpesa.consumerKey.trim() &&
      mpesa.hasConsumerSecret &&
      mpesa.hasPasskey,
  );

  const steps: SetupStep[] = [
    {
      key: "organisation",
      title: "Name your ISP",
      detail: organisationDone ? tenant?.name ?? "" : "Not set yet",
      href: "/dashboard/settings",
      done: organisationDone,
    },
    {
      key: "network",
      title: "Connect a MikroTik",
      detail: networkDone
        ? `${counts.routers} router(s), connector online`
        : counts.sites > 0
          ? "Site created, router not reporting"
          : "No site yet",
      href: "/dashboard/network",
      done: networkDone,
    },
    {
      key: "plan",
      title: "Create a package",
      detail: planDone ? `${counts.plans} active` : "None yet",
      href: "/dashboard/plans",
      done: planDone,
    },
    {
      key: "subscriber",
      title: "Add a subscriber",
      detail: subscriberDone
        ? `${counts.activeSubscriptions} active`
        : "Nobody on the network yet",
      href: "/dashboard/subscribers/new",
      done: subscriberDone,
    },
    {
      key: "mpesa",
      title: "Take M-Pesa",
      detail: mpesaDone
        ? "Live credentials saved"
        : mpesa.environment === "sandbox"
          ? "Sandbox only"
          : "Not configured",
      href: "/dashboard/settings",
      done: mpesaDone,
      optional: true,
    },
  ];

  const required = steps.filter((step) => !step.optional);
  return {
    steps,
    done: required.filter((step) => step.done).length,
    total: required.length,
  };
}
