import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { listNasDevices } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { Card, PageHeader, EmptyState } from "@/components/ui";
import { NetworkConsole } from "@/components/network-console";

export const dynamic = "force-dynamic";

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
          title="Three steps, and you are billing"
          description="Nothing here is a one-off setup. It is saved against your organisation, and it keeps working whether or not anyone is signed in."
        >
          <ol className="space-y-3 text-sm text-zinc-400">
            <li>
              <span className="text-zinc-200">1. Register the router.</span> Its
              address and the credentials it uses are stored encrypted. Signing
              out later does not disconnect it — the platform still reaches it
              for every apply and every check.
            </li>
            <li>
              <span className="text-zinc-200">2. Apply.</span> Tenvik points
              the router&apos;s RADIUS client at your server and opens the
              listener it uses to throttle and disconnect a live session.
            </li>
            <li>
              <span className="text-zinc-200">3. Verify, then work.</span> The
              check reads the router without changing it, so you know the
              wiring took. Then your dashboard opens with the router on it.
            </li>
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
          <p className="mt-3 text-xs text-zinc-600">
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
