import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { can } from "@/lib/routes";
import { Card, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

type StepState = "complete" | "action" | "optional";

interface SetupStep {
  number: string;
  title: string;
  description: string;
  href: string;
  label: string;
  state: StepState;
  detail: string;
  action: "manageSettings" | "manageNetwork" | "managePlans" | "manageSubscribers";
  required: boolean;
}

export default async function SetupPage() {
  const session = await requireStaff("/dashboard/setup");
  const now = Date.now();

  // Read the records that already define the operator's real configuration.
  // We deliberately do not create a second onboarding database whose
  // completion flags could drift away from the router, plans or subscribers.
  const facts = await withTenant(session.tenantId, async (tx) => {
    const [tenant, sites, routers, collectors, connectors, activePlans, customers, activeSubscriptions] =
      await Promise.all([
        tx.tenant.findUnique({
          where: { id: session.tenantId },
          select: {
            name: true,
            radiusServerIp: true,
            mpesaShortCode: true,
            mpesaConsumerKey: true,
          },
        }),
        tx.site.count({ where: { tenantId: session.tenantId, isActive: true } }),
        tx.nasDevice.findMany({
          where: { tenantId: session.tenantId, isActive: true },
          select: {
            id: true,
            name: true,
            wiringStatus: true,
            lastVerifiedAt: true,
            healthStatus: true,
            healthCheckedAt: true,
          },
          orderBy: { name: "asc" },
        }),
        tx.siteCollector.findMany({
          where: { tenantId: session.tenantId, status: { not: "revoked" } },
          select: { id: true, name: true, status: true, lastSeenAt: true },
        }),
        tx.networkConnector.findMany({
          where: { tenantId: session.tenantId, status: { not: "revoked" } },
          select: { id: true, name: true, status: true, lastSeenAt: true },
        }),
        tx.plan.count({ where: { tenantId: session.tenantId, isActive: true } }),
        tx.customer.count({ where: { tenantId: session.tenantId } }),
        tx.subscription.count({
          where: { tenantId: session.tenantId, status: { in: ["active", "trial"] } },
        }),
      ]);

    return {
      tenant,
      sites,
      routers,
      collectors,
      connectors,
      activePlans,
      customers,
      activeSubscriptions,
    };
  });

  const onlineCollector = facts.collectors.find(
    (collector) =>
      collector.status === "online" &&
      collector.lastSeenAt !== null &&
      now - collector.lastSeenAt.getTime() <= 2 * 60 * 1000,
  );
  const onlineConnector = facts.connectors.find(
    (connector) =>
      connector.status === "online" &&
      connector.lastSeenAt !== null &&
      now - connector.lastSeenAt.getTime() <= 2 * 60 * 1000,
  );
  const verifiedRouter = facts.routers.find(
    (router) => router.wiringStatus === "wired" && router.lastVerifiedAt !== null,
  );

  const steps: SetupStep[] = [
    {
      number: "01",
      title: "Confirm your organisation",
      description: "Your organisation is the owner of sites, routers, customers, packages and financial records.",
      href: "/dashboard/settings",
      label: "Review settings",
      state: facts.tenant?.name.trim() ? "complete" : "action",
      detail: facts.tenant?.name.trim() ? facts.tenant.name : "Organisation name is missing",
      action: "manageSettings",
      required: true,
    },
    {
      number: "02",
      title: "Create your first site",
      description: "A site identifies where your network equipment and subscribers are located.",
      href: "/dashboard/sites/manage",
      label: "Create first site",
      state: facts.sites > 0 ? "complete" : "action",
      detail: facts.sites > 0 ? `${facts.sites} active site(s) recorded` : "No active site has been created yet",
      action: "manageNetwork",
      required: true,
    },
    {
      number: "03",
      title: "Install a site discovery collector",
      description: "Run the collector inside the ISP network so private LAN discovery happens locally, not from Vercel.",
      href: "/dashboard/network",
      label: "Set up collector",
      state: onlineCollector ? "complete" : "action",
      detail: onlineCollector
        ? `${onlineCollector.name} checked in recently`
        : facts.collectors.length > 0
          ? "A collector is enrolled, but none has checked in during the last two minutes"
          : "No discovery collector is enrolled",
      action: "manageNetwork",
      required: true,
    },
    {
      number: "04",
      title: "Connect and verify your MikroTik",
      description: "Register the router, verify its connection and review the reported wiring result before provisioning subscribers.",
      href: "/dashboard/network",
      label: "Connect MikroTik",
      state: verifiedRouter ? "complete" : "action",
      detail: verifiedRouter
        ? `${verifiedRouter.name} has a successful wiring verification`
        : facts.routers.length > 0
          ? "Router registered; successful wiring verification is still outstanding"
          : "No active router is registered",
      action: "manageNetwork",
      required: true,
    },
    {
      number: "05",
      title: "Set the RADIUS server",
      description: "RADIUS is required for subscriber authentication on deployments using the Tenvik FreeRADIUS integration.",
      href: "/dashboard/settings",
      label: "Configure RADIUS",
      state: facts.tenant?.radiusServerIp?.trim() ? "complete" : "action",
      detail: facts.tenant?.radiusServerIp?.trim()
        ? `Server address saved: ${facts.tenant.radiusServerIp}`
        : "No organisation-level RADIUS server address is saved",
      action: "manageSettings",
      required: true,
    },
    {
      number: "06",
      title: "Create the packages you sell",
      description: "Define prices, download/upload speeds, validity and fair-use rules. Tenvik does not prefill demo packages.",
      href: "/dashboard/plans",
      label: "Create packages",
      state: facts.activePlans > 0 ? "complete" : "action",
      detail: facts.activePlans > 0 ? `${facts.activePlans} active package(s)` : "Your package catalogue is empty",
      action: "managePlans",
      required: true,
    },
    {
      number: "07",
      title: "Add your first real subscriber",
      description: "Create a customer and activate a subscription against one of your packages.",
      href: "/dashboard/subscribers/new",
      label: "Add subscriber",
      state: facts.customers > 0 && facts.activeSubscriptions > 0 ? "complete" : "action",
      detail: facts.customers > 0
        ? `${facts.customers} customer(s); ${facts.activeSubscriptions} active or trial subscription(s)`
        : "No customers have been added",
      action: "manageSubscribers",
      required: true,
    },
    {
      number: "08",
      title: "Enable remote management",
      description: "The management connector keeps the cloud connected to your local RouterOS network after initial setup.",
      href: "/dashboard/network",
      label: "Review connector",
      state: onlineConnector ? "complete" : "action",
      detail: onlineConnector
        ? `${onlineConnector.name} is connected`
        : facts.connectors.length > 0
          ? "A connector is enrolled but has not checked in recently"
          : "No management connector is connected yet",
      action: "manageNetwork",
      required: true,
    },
    {
      number: "09",
      title: "Configure M-Pesa collections",
      description: "Connect Daraja credentials if you want automated M-Pesa payment prompts and callbacks. Manual payment recording remains separate.",
      href: "/dashboard/settings",
      label: "Configure M-Pesa",
      state:
        facts.tenant?.mpesaShortCode?.trim() && facts.tenant?.mpesaConsumerKey?.trim()
          ? "complete"
          : "optional",
      detail:
        facts.tenant?.mpesaShortCode?.trim() && facts.tenant?.mpesaConsumerKey?.trim()
          ? "Paybill or shortcode and consumer key are saved"
          : "Optional: payment automation is not configured",
      action: "manageSettings",
      required: false,
    },
  ];

  const visibleSteps = steps.filter((step) => can(session.role, step.action));
  const requiredSteps = visibleSteps.filter((step) => step.required);
  const completedRequired = requiredSteps.filter((step) => step.state === "complete").length;
  const progress = requiredSteps.length
    ? Math.round((completedRequired / requiredSteps.length) * 100)
    : 0;
  const ready = completedRequired === requiredSteps.length;

  return (
    <>
      <PageHeader
        title="Setup guide"
        description="A live checklist of the real configuration in your Tenvik organisation."
      />

      <section className="mb-6 border-y border-zinc-800 py-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-400">
              {ready ? "Required setup complete" : "Configuration progress"}
            </p>
            <h2 className="mt-2 text-2xl font-semibold text-zinc-100">
              {completedRequired} of {requiredSteps.length} required checks complete
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
              {ready
                ? "The required records and recent connectivity checks are present. Complete a real subscriber login, billing and usage test before declaring the network live."
                : "Work through the outstanding items below. Completion is calculated from your saved organisation records and recent collector/router check-ins."}
            </p>
          </div>
          <div className="min-w-36 text-right">
            <p className="font-mono text-3xl tabular-nums text-zinc-100">{progress}%</p>
            <p className="text-xs text-zinc-500">required setup</p>
          </div>
        </div>
        <div
          className="mt-4 h-2 overflow-hidden rounded-full bg-zinc-800"
          role="progressbar"
          aria-label="Required setup progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
        >
          <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${progress}%` }} />
        </div>
      </section>

      <div className="space-y-0">
        {visibleSteps.map((step) => {
          const complete = step.state === "complete";
          const optional = step.state === "optional";
          return (
            <article
              key={step.number}
              className="grid gap-3 border-b border-zinc-800 py-5 sm:grid-cols-[3rem_minmax(0,1fr)_auto] sm:items-start"
            >
              <span className="font-mono text-sm text-zinc-500">{step.number}</span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold text-zinc-100">{step.title}</h3>
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                      complete
                        ? "bg-emerald-500/10 text-emerald-400"
                        : optional
                          ? "bg-zinc-800 text-zinc-400"
                          : "bg-amber-500/10 text-amber-400"
                    }`}
                  >
                    {complete ? "Verified" : optional ? "Optional" : "Action needed"}
                  </span>
                </div>
                <p className="mt-1 text-sm leading-6 text-zinc-400">{step.description}</p>
                <p className={`mt-2 text-xs ${complete ? "text-emerald-400" : "text-zinc-500"}`}>
                  {step.detail}
                </p>
              </div>
              <Link
                href={step.href}
                className="inline-flex min-h-9 items-center justify-center rounded-panel border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-emerald-500/60 hover:text-emerald-400"
              >
                {complete ? "Review" : step.label}
              </Link>
            </article>
          );
        })}
      </div>

      <div className="mt-6">
        <Card title="Before declaring your ISP live">
          <ul className="space-y-2 text-sm leading-6 text-zinc-400">
            <li>Test a real subscriber login on the access network.</li>
            <li>Confirm a billing period and usage counters reconcile against router readings.</li>
            <li>Verify payment callbacks or manually recorded payments against the ledger.</li>
            <li>Test fair-use throttling and restoration on a controlled test subscriber.</li>
            <li>Leave the local network and confirm the cloud dashboard and remote connector still work from another internet connection.</li>
          </ul>
          <p className="mt-4 text-xs text-zinc-500">
            These are operational acceptance tests. The checklist does not mark them complete until the platform has evidence for them.
          </p>
        </Card>
      </div>
    </>
  );
}
