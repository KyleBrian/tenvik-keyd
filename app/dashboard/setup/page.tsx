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
    mpesa.paybill.trim() &&
      mpesa.consumerKey.trim() &&
      mpesa.hasConsumerSecret &&
      mpesa.hasPasskey,
  );
  const readyForAcceptance =
    organisationSaved &&
    radiusConfigured &&
    networkVerified &&
    plansSaved &&
    subscribersSaved;

  const steps = [
    {
      number: "01",
      title: "Organisation and platform settings",
      description:
        "Confirm the ISP name and the FreeRADIUS server address. These settings identify your business and where subscriber authentication is handled.",
      detail: [
        `Organisation: ${organisationSaved ? tenant?.name : "Not configured"}`,
        `RADIUS server: ${radiusConfigured ? tenant?.radiusServerIp : "Not configured"}`,
      ],
      state: organisationSaved && radiusConfigured ? "saved" as const : "needed" as const,
      href: "/dashboard/settings",
      label: "Configure settings",
      action: "manageSettings" as const,
    },
    {
      number: "02",
      title: "Sites, routers and remote connection",
      description:
        "Register your service locations and MikroTik routers. For remote management, enrol a site connector and confirm that it is checking in from the ISP network.",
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
      title: "Internet packages",
      description:
        "Create the packages you actually sell: access type, download and upload speeds, price, billing period and fair-use policy.",
      detail: [`${counts.activePlans} active package(s)`],
      state: plansSaved ? "saved" as const : "needed" as const,
      href: "/dashboard/plans",
      label: "Manage packages",
      action: "managePlans" as const,
    },
    {
      number: "04",
      title: "Customers and subscriptions",
      description:
        "Add a real customer, assign a package and confirm that the subscription is provisioned through the selected access method.",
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
      title: "Payment collection",
      description:
        "M-Pesa is optional during initial setup if you will record payments manually. Configure Daraja when you are ready to accept and reconcile automated payments.",
      detail: [
        mpesaConfigured
          ? "M-Pesa account and required STK Push credentials are saved"
          : "M-Pesa automation is not fully configured",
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
        description="A practical path from a new ISP account to a verified, remotely manageable network."
      />

      <div className="mb-6 rounded-panel border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400">
              Setup readiness
            </p>
            <h2 className="mt-2 text-xl font-semibold text-zinc-100">
              {readyForAcceptance ? "Ready for controlled acceptance testing" : "Complete the required steps"}
            </h2>
          </div>
          <StateLabel state={readyForAcceptance ? "verified" : "needed"} />
        </div>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-400">
          Progress is calculated from your saved organisation settings and live platform records.
          Opening a page does not mark a step complete, and a queued router command is not treated
          as a successful verification.
        </p>
        <p className="mt-3 text-xs leading-5 text-zinc-500">
          Network verification requires an active router with a recent healthy check and an online,
          unexpired site management connector. The connector must remain inside your ISP network;
          the dashboard itself remains available from anywhere with internet access.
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
              {step.number === "02" && (
                <Link
                  href="/dashboard/network/remote"
                  className="text-sm text-emerald-400 hover:text-emerald-300"
                >
                  Enrol remote connector →
                </Link>
              )}
            </div>
          </Card>
        ))}
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card title="What still needs a real-world test">
          <ul className="space-y-2 text-sm leading-6 text-zinc-400">
            <li>Authenticate a test subscriber through the configured RADIUS path.</li>
            <li>Verify live usage counters against the router and subscriber session.</li>
            <li>Confirm a fair-use change is read back from the router before it is reported as applied.</li>
            <li>Leave the ISP LAN and verify monitoring and management from another internet connection.</li>
          </ul>
          <p className="mt-3 text-xs leading-5 text-zinc-500">
            These checks cannot be marked complete from database records alone. Run them against your lab router before going live.
          </p>
        </Card>
        <Card title="Need help with the next step?">
          <p className="text-sm leading-6 text-zinc-400">
            Work through the guide in order. Keep router credentials and shared secrets inside Tenvik&apos;s
            configuration screens; do not paste them into chat or support messages.
          </p>
          <Link
            href="/dashboard/network"
            className="mt-4 inline-flex text-sm text-emerald-400 hover:text-emerald-300"
          >
            Open network setup →
          </Link>
        </Card>
      </div>
    </>
  );
}
