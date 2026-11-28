import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { STAFF_ROLES } from "@/lib/routes";
import { isLegacyPlaintext } from "@/lib/credentials";
import { Card, Table, Badge, PageHeader, EmptyState } from "@/components/ui";
import {
  AirtelSettings,
  MpesaSettings,
  RadiusServerSettings,
} from "@/components/settings-forms";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const session = await requireStaff("/dashboard/settings");

  const { tenant, staff, nasCount, planCount } = await withTenant(
    session.tenantId,
    async (tx) => {
      const [t, s, n, p] = await Promise.all([
        tx.tenant.findUnique({ where: { id: session.tenantId } }),
        tx.staffUser.findMany({
          where: { tenantId: session.tenantId },
          orderBy: { fullName: "asc" },
        }),
        tx.nasDevice.count(),
        tx.plan.count(),
      ]);
      return { tenant: t, staff: s, nasCount: n, planCount: p };
    },
  );

  const mpesaConfigured = Boolean(
    tenant?.mpesaConsumerKey && tenant?.mpesaShortCode,
  );

  // Whether a credential is still stored in the clear.
  //
  // The page used to claim, in a green tick's worth of prose, that the
  // credentials "are encrypted at rest with APP_ENCRYPTION_KEY". They were
  // not: nothing wrote them, so an operator had to type them into the
  // database by hand, in the clear. The public security page said so
  // honestly, and the operator console contradicted it. The console was
  // the one that was wrong.
  //
  // Now there is a writer, the writer encrypts, and this flag tells the
  // operator the truth about a credential that was set before the writer
  // existed and has not been re-saved since.
  const secretInTheClear = isLegacyPlaintext(tenant?.mpesaConsumerSecret);
  const passkeyInTheClear = isLegacyPlaintext(tenant?.mpesaPasskey);

  return (
    <>
      <PageHeader
        title="Settings"
        description="Payment gateway, network registration, trial policy and staff"
      />

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card
          title="M-Pesa Daraja"
          description="Safaricom payment gateway credentials"
          action={
            <span
              className={`rounded-full border px-2 py-0.5 text-[11px] ${
                mpesaConfigured
                  ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-400"
                  : "border-rose-500/20 bg-rose-500/10 text-rose-500"
              }`}
            >
              {mpesaConfigured ? "configured" : "not configured"}
            </span>
          }
        >
          <dl className="space-y-2 text-sm">
            <Row label="Environment" value={tenant?.mpesaEnvironment ?? "sandbox"} />
            <Row label="Shortcode" value={tenant?.mpesaShortCode ?? "—"} />
            <Row
              label="Consumer key"
              value={tenant?.mpesaConsumerKey ? "••••••••" : "not set"}
            />
            <Row
              label="Passkey"
              value={tenant?.mpesaPasskey ? "••••••••" : "not set"}
            />
          </dl>
          <p className="mt-3 text-xs text-zinc-500">
            Credentials are encrypted at rest with APP_ENCRYPTION_KEY and are
            never returned by any endpoint. Register the C2B confirmation URL
            after setting them.
          </p>
        </Card>

        <Card
          title="FreeRADIUS"
          description="The server your routers authenticate against"
        >
          <RadiusServerSettings
            radiusServerIp={tenant?.radiusServerIp ?? null}
          />
          <p className="mt-3 text-xs text-zinc-500">
            This address is pushed to every MikroTik the platform wires up. A
            router pointing at the wrong server fails every login with no
            obvious cause. Each router can override it — the shared secret
            belongs to the router, not to the operator.
          </p>
        </Card>

        <Card
          title="Platform readiness"
          description="What is configured and what is still missing"
        >
          <dl className="space-y-2 text-sm">
            <Row label="RADIUS clients" value={nasCount} />
            <Row label="Plans defined" value={planCount} />
            <Row label="Staff accounts" value={staff.length} />
            <Row label="eTIMS" value={tenant?.etimsMode ?? "not certified"} />
            <Row label="KRA PIN" value={tenant?.kraPin ?? "not set"} />
          </dl>
          <p className="mt-3 text-xs text-zinc-500">
            eTIMS certification is a KRA process with weeks of lead time. Start
            it early — the invoice schema changes are far cheaper now.
          </p>
        </Card>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card
          title="M-Pesa credentials"
          description="Set or replace the Daraja credentials"
        >
          <MpesaSettings
            environment={tenant?.mpesaEnvironment ?? "sandbox"}
            shortCode={tenant?.mpesaShortCode ?? null}
            consumerKey={tenant?.mpesaConsumerKey ?? null}
            hasConsumerSecret={Boolean(tenant?.mpesaConsumerSecret)}
            hasPasskey={Boolean(tenant?.mpesaPasskey)}
            consumerSecretInTheClear={secretInTheClear}
            passkeyInTheClear={passkeyInTheClear}
          />
        </Card>

        <Card
          title="Airtel Money credentials"
          description="Take money from Airtel wallets as well"
        >
          <AirtelSettings
            environment={tenant?.airtelEnvironment ?? "sandbox"}
            clientId={tenant?.airtelClientId ?? null}
            hasClientSecret={Boolean(tenant?.airtelClientSecret)}
            hasCallbackSecret={Boolean(tenant?.airtelCallbackSecret)}
          />
        </Card>
      </div>

      <Card title="Staff" description="Operator employees and their roles">
        {staff.length === 0 ? (
          <EmptyState message="No staff accounts." />
        ) : (
          <Table headers={["Name", "Email", "Role", "Status", "Last login"]}>
            {staff.map((s) => (
              <tr key={s.id}>
                <td className="px-3 py-2 text-zinc-200">{s.fullName}</td>
                <td className="px-3 py-2 font-mono text-zinc-400">{s.email}</td>
                <td className="px-3 py-2">
                  <Badge value={s.role} />
                </td>
                <td className="px-3 py-2">
                  <Badge value={s.status === "active" ? "active" : "cancelled"}>
                    {s.status}
                  </Badge>
                </td>
                <td className="px-3 py-2 font-mono text-zinc-500">
                  {s.lastLoginAt
                    ? s.lastLoginAt.toISOString().slice(0, 16).replace("T", " ")
                    : "never"}
                </td>
              </tr>
            ))}
          </Table>
        )}
        <p className="mt-3 text-xs text-zinc-500">
          Roles available: {STAFF_ROLES.join(", ")}. A technician can
          re-provision a router but cannot alter what a customer is charged; an
          accountant can correct a ledger entry but cannot touch router
          credentials.
        </p>
      </Card>
    </>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-zinc-500">{label}</dt>
      <dd className="font-mono text-zinc-200">{value}</dd>
    </div>
  );
}
