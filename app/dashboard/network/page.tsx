import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { listNasDevices } from "@/lib/data";
import { Card, Table, Badge, PageHeader, EmptyState, Button } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function NetworkPage() {
  const session = await requireStaff("/dashboard/network");
  const devices = await listNasDevices(session);

  return (
    <>
      <PageHeader
        title="Network"
        description="Connect and manage the MikroTik routers that serve your subscribers."
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Card title="Connected routers" description="Registered NAS devices">
          <p className="text-3xl font-semibold tracking-tight text-ink">{devices.length}</p>
          <p className="mt-1 text-xs text-ink-muted">Ready for provisioning</p>
        </Card>
        <Card title="RouterOS access" description="Management connection">
          <p className="text-sm font-medium text-viridian">Secure TCP connection</p>
          <p className="mt-1 text-xs text-ink-muted">Credentials stay server-side</p>
        </Card>
        <Card title="Discovery" description="Find routers on your LAN">
          <p className="text-sm font-medium text-ink">Local connector required</p>
          <p className="mt-1 text-xs text-ink-muted">Hosted previews cannot scan private networks</p>
        </Card>
      </div>

      <Card
        title="MikroTik routers"
        description="Routers registered as NAS clients against the FreeRADIUS server"
        action={
          <Link
            href="/integrations"
            className="text-xs font-medium text-viridian hover:text-viridian-dark"
          >
            Connection guide
          </Link>
        }
      >
        {devices.length === 0 ? (
          <EmptyState message="No routers registered. Add a RADIUS client to start provisioning subscribers." />
        ) : (
          <Table
            headers={["Name", "NAS name", "Vendor", "CoA port", "Status", "Test"]}
          >
            {devices.map((d) => (
              <tr key={d.id}>
                <td className="px-3 py-2 text-zinc-200">{d.name}</td>
                <td className="px-3 py-2 font-mono text-zinc-400">{d.nasName}</td>
                <td className="px-3 py-2 text-zinc-400 capitalize">{d.vendor}</td>
                <td className="px-3 py-2 font-mono text-zinc-400">{d.coaPort}</td>
                <td className="px-3 py-2">
                  <Badge value={d.isActive ? "active" : "cancelled"}>
                    {d.isActive ? "active" : "disabled"}
                  </Badge>
                </td>
                <td className="px-3 py-2">
                  <form method="post" action="/api/network/test">
                    <input type="hidden" name="nasDeviceId" value={d.id} />
                    <Button type="submit" variant="secondary">
                      Test
                    </Button>
                  </form>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="RADIUS checklist">
          <ul className="space-y-2 text-sm text-zinc-400">
            <li>
              1. On the router: <code className="text-zinc-300">/ppp aaa set use-radius=yes</code>
            </li>
            <li>
              2. On the router:{" "}
              <code className="text-zinc-300">/ip hotspot profile set default use-radius=yes</code>
            </li>
            <li>
              3. On the router:{" "}
              <code className="text-zinc-300">/radius incoming set accept=yes port=3799</code>{" "}
              for CoA and Disconnect
            </li>
            <li>4. The shared secret here must match the router's RADIUS client secret.</li>
            <li>5. Test with the Network test button above.</li>
          </ul>
        </Card>

        <Card title="What a failing test means">
          <ul className="space-y-2 text-sm text-zinc-400">
            <li>
              <span className="text-zinc-300">Timeout</span> — the router is not
              sending Access-Requests. Check the RADIUS server IP and secret.
            </li>
            <li>
              <span className="text-zinc-300">Reject</span> — the router reached
              the server but the credentials or subscription state failed.
            </li>
            <li>
              <span className="text-zinc-300">Error</span> — the server
              answered but the shared secret did not validate.
            </li>
          </ul>
        </Card>
      </div>
    </>
  );
}
