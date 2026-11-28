import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { listNasDevices } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { Card, PageHeader, EmptyState } from "@/components/ui";
import { NetworkConsole } from "@/components/network-console";
import { DeviceDiscoveryCard } from "@/components/device-discovery";
import { RouterDiscoveryCard } from "@/components/router-discovery";

export const dynamic = "force-dynamic";

/**
 * The network page.
 *
 * THE ORDER OF THE CARDS
 *
 * Discovery comes first, and it is the default way to add a router. The
 * technician points at the box they have been handed, the platform finds
 * it, and they adopt it. No address, no MAC, no name typed by hand.
 *
 * The five-step procedure below is still there for the first run, because
 * it explains what is about to happen to their MikroTik — the platform
 * writes four settings into it, and an operator deserves to know that
 * before it happens.
 *
 * The old sweep panel and the manual registration form are both still
 * here, further down, behind disclosures. They are the advanced path,
 * not the front door.
 */
const STEPS = [
  {
    n: "1",
    title: "Find the router",
    body: "Tenvik asks the routers it already manages what is around them, or sweeps your own private range when there are none yet. It reports what it found and changes nothing.",
  },
  {
    n: "2",
    title: "Adopt it",
    body: "You pick the device and give the password. Tenvik logs in, reads what the hardware says about itself, and registers it against the site it was found at. The address, the RouterOS credentials and the shared secret are stored encrypted against your organisation.",
  },
  {
    n: "3",
    title: "Apply",
    body: "Tenvik writes four settings into the router: the RADIUS client, PPPoE authentication, hotspot authentication, and the CoA listener it uses to throttle and disconnect a live session. This happens only when you ask for it.",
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
            className="text-xs font-medium text-emerald-400 hover:text-emerald-400"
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

      {/*
        The discovery panel comes first, always. It is the default way to
        add a router, and the manual path is one disclosure away inside
        it.
      */}
      <div className={firstRun ? "mt-4 mb-4" : "mb-4"}>
        <DeviceDiscoveryCard />
      </div>

      {/*
        The original sweep panel. It is still useful — it is the fastest
        way to check one specific address — but it is no longer the first
        thing on the page.
      */}
      {devices.length === 0 && (
        <div className="mb-4">
          <RouterDiscoveryCard />
        </div>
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
