import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { Card, PageHeader, EmptyState } from "@/components/ui";
import { AccessConsole } from "@/components/access-console";

export const dynamic = "force-dynamic";

/**
 * The access accounts on the operator's routers.
 *
 * This is the page that answers the question the operator cannot answer
 * anywhere else: is the router in step with the records. Every subscriber
 * is an account on a piece of hardware, and the two sides drift apart.
 * Somebody adds a user in WinBox. Somebody deletes a row in the office. A
 * router is swapped and never re-provisioned.
 *
 * So the page reads the router and compares it against what the platform
 * expects, and it separates the difference into the three things an
 * operator can act on: somebody is billed and cannot connect, an account is
 * switched off, and an account exists that nobody is billing for.
 *
 * Nothing is written until the operator presses the button.
 */
export default async function AccessPage() {
  const session = await requireStaff("/dashboard/access");

  const devices = await withTenant(session.tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: { tenantId: session.tenantId, isActive: true },
      select: { id: true, name: true, nasName: true, ipAddress: true },
      orderBy: { name: "asc" },
    }),
  );

  return (
    <>
      <PageHeader
        title="Access accounts"
        description="Hotspot users and PPPoE secrets, read off the routers and compared against the subscribers you are billing"
      />

      {devices.length === 0 ? (
        <Card title="No routers yet">
          <EmptyState message="Register a MikroTik on the network page first." />
        </Card>
      ) : (
        <div className="space-y-4">
          {devices.map((device) => (
            <AccessConsole
              key={device.id}
              nasDeviceId={device.id}
              nasName={device.name}
              host={device.ipAddress ?? device.nasName}
            />
          ))}
        </div>
      )}
    </>
  );
}
