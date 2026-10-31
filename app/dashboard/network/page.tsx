import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { listNasDevices } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { Card, PageHeader, EmptyState } from "@/components/ui";
import { NetworkConsole } from "@/components/network-console";

export const dynamic = "force-dynamic";

/**
 * The network page.
 *
 * The order of the steps here is the order of the published integration
 * procedure, because the two are the same procedure. The website explains
 * it to somebody who is not signed in; this page walks somebody who is.
 *
 * Scanning comes first because it is free and it changes nothing. An
 * operator who has typed the wrong address finds out before the router is
 * saved, rather than after.
 */
const STEPS = [
  {
    n: "1",
    title: "Scan the router",
    body: "Tenvik opens the RouterOS API, logs in, and tells you what the router is and how it is currently wired. It changes nothing, so it is safe to run as often as you like.",
  },
  {
    n: "2",
    title: "Register it",
    body: "The address, the RouterOS credentials and the shared secret are stored encrypted against your organisation. Signing out later does not disconnect the router — the platform still reaches it for every apply and every check.",
  },
  {
    n: "3",
    title: "Apply",
    body: "Tenvik writes four settings into the router: the RADIUS client, PPPoE authentication, hotspot authentication, and the CoA listener it uses to throttle and disconnect a live session.",
  },
  {
    n: "4",
    title: "Verify",
    body: "The same four settings are read back without changing anything. The report is line by line, so you are told which one is wrong rather than that something is.",
  },
  {
    n: "5",
    title: "Test",
    body: "A real RADIUS access request is sent to your server with a subscriber's credentials. That is the only answer that settles whether authentication works end to end.",
  },
];

export default async function NetworkPage() {
  const session = await requireStaff("/dashboard/network");
  const devices = await listNasDevices(session);
  const firstRun = devices.length === 0;

  const tenant = await withTenant(session.tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: session.tenantId },
      select: { radiusServerIp: true },
    }),
  );

  return (
    <>
      <PageHeader
        title={firstRun ? "Connect your router" : "Network"}
        description={
          firstRun
            ? "Tenvik bills your subscribers, but their access is controlled by your MikroTik. So the router comes first — the dashboard opens once it is wired."
            : "Connect and manage the MikroTik routers that serve your subscribers."
        }
        action={
          <Link
            href="/dashboard/settings"
            className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
          >
            RADIUS server settings
          </Link>
        }
      />

      {firstRun && (
        <Card
          title="Five steps, and you are billing"
          description="Nothing here is a one-off setup. It is saved against your organisation, and it keeps working whether or not anyone is signed in."
        >
          <ol className="space-y-3 text-sm text-zinc-400">
            {STEPS.map((step) => (
              <li key={step.n}>
                <span className="text-zinc-200">
                  {step.n}. {step.title}.
                </span>{" "}
                {step.body}
              </li>
            ))}
          </ol>
        </Card>
      )}

      <div className={firstRun ? "mb-4" : ""}>
        <Card
          title="MikroTik routers"
          description="Register a router, point it at the RADIUS server, and verify the wiring"
        >
          <NetworkConsole
            devices={devices.map((d) => ({
              ...d,
              lastVerifiedAt: d.lastVerifiedAt
                ? d.lastVerifiedAt.toISOString()
                : null,
            }))}
            tenantRadiusServerIp={tenant?.radiusServerIp ?? null}
          />
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="What Apply does">
          <ul className="space-y-2 text-sm text-zinc-400">
            <li>
              1. Points the router&apos;s RADIUS client at the RADIUS server,
              with the shared secret.
            </li>
            <li>
              2. Sets <code className="text-zinc-300">/ppp aaa use-radius=yes</code>{" "}
              so PPPoE subscribers are checked against the platform.
            </li>
            <li>
              3. Sets <code className="text-zinc-300">/ip hotspot profile use-radius=yes</code>{" "}
              for hotspot logins.
            </li>
            <li>
              4. Opens the CoA listener on{" "}
              <code className="text-zinc-300">/radius incoming accept=yes</code> so
              the platform can throttle and disconnect a session.
            </li>
          </ul>
          <p className="mt-3 text-xs text-zinc-500">
            Apply is idempotent. Running it on a router that is already wired
            changes nothing and says so. Verify checks without changing
            anything.
          </p>
        </Card>

        <Card title="What a failing check means">
          <ul className="space-y-2 text-sm text-zinc-400">
            <li>
              <span className="text-zinc-300">not set — radius client</span> — the
              router does not know where the RADIUS server is.
            </li>
            <li>
              <span className="text-zinc-300">not set — ppp</span> — the router
              authenticates subscribers locally, so every subscriber in the
              platform is silently ignored.
            </li>
            <li>
              <span className="text-zinc-300">not set — hotspot</span> — hotspot
              logins are not checked against the platform.
            </li>
            <li>
              <span className="text-zinc-300">not set — coa</span> — the platform
              cannot throttle or disconnect a live session.
            </li>
          </ul>
          {devices.length === 0 && (
            <div className="mt-3">
              <EmptyState message="Register your first router above." />
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
