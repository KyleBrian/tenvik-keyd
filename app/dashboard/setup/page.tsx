import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { can } from "@/lib/routes";
import { readMpesaSettings } from "@/lib/mpesa-settings";
import { Card, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

type SetupState = "verified" | "saved" | "needed" | "optional";

function StateLabel({ state }: { state: SetupState }) {
  const labels: Record<SetupState, string> = {
    verified: "Verified",
    saved: "Saved",
    needed: "Needs setup",
    optional: "Optional",
  };
  const styles: Record<SetupState, string> = {
    verified: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    saved: "border-sky-500/30 bg-sky-500/10 text-sky-300",
    needed: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    optional: "border-zinc-700 bg-zinc-800/60 text-zinc-400",
  };

  return (
    <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-medium ${styles[state]}`}>
      {labels[state]}
    </span>
  );
}

export default async function SetupPage() {
  const session = await requireStaff("/dashboard/setup");
  const now = new Date();
  const recentSince = new Date(now.getTime() - 10 * 60 * 1000);
  const onlineSince = new Date(now.getTime() - 2 * 60 * 1000);

  const [tenant, counts, mpesa] = await Promise.all([
    withTenant(session.tenantId, (tx) =>
      tx.tenant.findUnique({
        where: { id: session.tenantId },
        select: { name: true, radiusServerIp: true },
      }),
    ),
    withTenant(session.tenantId, async (tx) => {
      const [
        sites,
        activeRouters,
        healthyRouters,
        onlineConnectors,
        onlineCollectors,
        activePlans,
        customers,
        activeSubscriptions,
      ] = await Promise.all([
        tx.site.count({ where: { isActive: true } }),
        tx.nasDevice.count({ where: { isActive: true } }),
        tx.routerHealth.count({
          where: { ok: true, checkedAt: { gte: recentSince } },
        }),
        tx.networkConnector.count({
          where: {
            status: "online",
            revokedAt: null,
            tokenExpiresAt: { gt: now },
            lastSeenAt: { gte: onlineSince },
          },
        }),
        tx.siteCollector.count({
          where: {
            status: "online",
            lastSeenAt: { gte: onlineSince },
          },
        }),
        tx.plan.count({ where: { isActive: true } }),
        tx.customer.count(),
        tx.subscription.count({ where: { status: "active" } }),
      ]);

      return {
        sites,
        activeRouters,
        healthyRouters,
        onlineConnectors,
        onlineCollectors,
        activePlans,
        customers,
        activeSubscriptions,
      };
    }),
    readMpesaSettings(session.tenantId),
  ]);

  const organisationSaved = Boolean(tenant?.name.trim());
  const radiusConfigured = Boolean(tenant?.radiusServerIp?.trim());
  const networkVerified =
    counts.activeRouters > 0 &&
    counts.healthyRouters > 0 &&
    counts.onlineConnectors > 0;
  const plansSaved = counts.activePlans > 0;
  const subscribersSaved =
    counts.customers > 0 && counts.activeSubscriptions > 0;
  const mpesaConfigured = Boolean(
    mpesa.environment === "production" &&
      mpesa.paybill.trim() &&
      mpesa.consumerKey.trim() &&
      mpesa.hasConsumerSecret &&
      mpesa.hasPasskey,
  );
  const readyForAcceptance =
    organisationSaved &&
    networkVerified &&
    plansSaved &&
    subscribersSaved;

  const steps = [
    {
      number: "01",
      title: "Your ISP",
      description: "Confirm your business name. You can finish the advanced settings later.",
      detail: [`Organisation: ${organisationSaved ? tenant?.name : "Not configured"}`],
      state: organisationSaved ? "saved" as const : "needed" as const,
      href: "/dashboard/settings",
      label: "Configure settings",
      action: "manageSettings" as const,
    },
    {
      number: "02",
      title: "Connect your MikroTik",
      description: "Create a site, connect your router and link the Tenvik Windows client. We will check that the router is reachable.",
      detail: [
        `${counts.sites} active site(s)`,
        `${counts.activeRouters} active router(s); ${counts.healthyRouters} recent healthy check(s)`,
        `${counts.onlineConnectors} online management connector(s)`,
        `${counts.onlineCollectors} online discovery collector(s)`,
      ],
      state: networkVerified ? "verified" as const : "needed" as const,
      href: "/dashboard/network",
      label: "Configure network",
      action: "manageNetwork" as const,
    },
    {
      number: "03",
      title: "Create your first package",
      description: "Set the name, speed and price of an internet package.",
      detail: [`${counts.activePlans} active package(s)`],
      state: plansSaved ? "saved" as const : "needed" as const,
      href: "/dashboard/plans",
      label: "Manage packages",
      action: "managePlans" as const,
    },
    {
      number: "04",
      title: "Add your first subscriber",
      description: "Create a real customer, choose the package and provision their access on the router.",
      detail: [
        `${counts.customers} customer(s)`,
        `${counts.activeSubscriptions} active subscription(s)`,
      ],
      state: subscribersSaved ? "saved" as const : "needed" as const,
      href: "/dashboard/subscribers/new",
      label: "Add a subscriber",
      action: "manageSubscribers" as const,
    },
    {
      number: "05",
      title: "Advanced authentication",
      description: "Optional. Configure FreeRADIUS if your network uses central subscriber authentication. Local MikroTik users do not need this step to get started.",
      detail: [radiusConfigured ? `RADIUS server: ${tenant?.radiusServerIp}` : "FreeRADIUS is not configured"],
      state: radiusConfigured ? "saved" as const : "optional" as const,
      href: "/dashboard/settings",
      label: "Review authentication",
      action: "manageSettings" as const,
    },
    {
      number: "06",
      title: "Payment collection",
      description: "Optional. Add M-Pesa when you are ready to automate collections. You can record payments manually first.",
      detail: [
        mpesaConfigured
          ? "Live M-Pesa credentials are saved"
          : mpesa.environment === "sandbox"
            ? "Sandbox only — live payments are not enabled"
            : "Live M-Pesa is not configured",
        mpesa.hasInitiatorPassword
          ? "Initiator password is saved"
          : "Initiator password is not saved (only needed for supported payout flows)",
      ],
      state: mpesaConfigured ? "saved" as const : "optional" as const,
      href: "/dashboard/settings",
      label: "Configure payments",
      action: "manageSettings" as const,
    },
  ].filter((step) => can(session.role, step.action));

  return (
    <>
      <PageHeader
        title="Setup guide"
        description="Connect your router, create a package and get your first subscriber online."
      />

      <div className="mb-6 rounded-panel border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400">
              Setup readiness
            </p>
            <h2 className="mt-2 text-xl font-semibold text-zinc-100">
              {readyForAcceptance ? "Core setup ready for testing" : "Let’s get your first connection working"}
            </h2>
          </div>
          <StateLabel state={readyForAcceptance ? "verified" : "needed"} />
        </div>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-400">
          Tenvik checks saved details and real router responses. Opening a page does not count as a completed step.
        </p>
        <p className="mt-3 text-xs leading-5 text-zinc-500">
          Keep the Windows client running on your ISP network so Tenvik can reach the router securely.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {steps.map((step) => (
          <Card key={step.number} title={`${step.number} — ${step.title}`}>
            <div className="mb-3">
              <StateLabel state={step.state} />
            </div>
            <p className="text-sm leading-6 text-zinc-400">{step.description}</p>
            <ul className="mt-4 space-y-1.5 text-sm text-zinc-300">
              {step.detail.map((item) => (
                <li key={item} className="flex gap-2">
                  <span className="text-zinc-500">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Link
                href={step.href}
                className="inline-flex rounded-panel bg-emerald-500 px-3 py-2 text-sm font-medium text-zinc-950 transition hover:bg-emerald-400"
              >
                {step.label}
              </Link>
            </div>
          </Card>
        ))}
      </div>

      <details className="mt-6 rounded-panel border border-zinc-800 bg-zinc-900/60 p-4">
        <summary className="cursor-pointer text-sm font-medium text-zinc-200">
          Fast MikroTik setup
        </summary>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-zinc-400">
          <li>Create a site, then add the router name and its actual LAN address on the Network page.</li>
          <li>Generate the one-time setup code and copy the router ID shown beside it.</li>
          <li>Open the Tenvik Windows Setup Assistant and enter the code, then the router ID.</li>
          <li>Enter the router LAN address, RouterOS API port (usually 8728), username and password in the assistant. Credentials stay on this computer.</li>
        </ol>
        <Link
          href="/dashboard/network"
          className="mt-4 inline-flex text-sm font-medium text-emerald-400 hover:text-emerald-300"
        >
          Open router setup →
        </Link>
      </details>

      <details className="mt-4 rounded-panel border border-zinc-800 bg-zinc-900/60 p-4">
        <summary className="cursor-pointer text-sm font-medium text-zinc-200">
          Final checks before going live
        </summary>
        <ul className="mt-3 space-y-2 text-sm text-zinc-400">
          <li>Test a real subscriber login through the selected authentication method.</li>
          <li>Compare live usage with the router&apos;s counters.</li>
          <li>Verify fair-use changes on the router before reporting them as applied.</li>
          <li>Test remote management from another internet connection.</li>
        </ul>
      </details>
    </>
  );
}
