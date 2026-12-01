import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { STAFF_ROLES } from "@/lib/routes";
import { isLegacyPlaintext } from "@/lib/credentials";
import { Card, Table, Badge, PageHeader, EmptyState } from "@/components/ui";
import {
  AccessSettings,
  AirtelSettings,
  MpesaTillSettings,
  RadiusServerSettings,
  SupportSettings,
} from "@/components/settings-forms";
import { readMpesaSettings } from "@/lib/mpesa-settings";
import { readSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

/**
 * The settings.
 *
 * Everything an operator sets once and then leaves alone:
 *
 *   * the M-Pesa account — the till the customers pay into, and the
 *     credentials that move the money
 *   * the Airtel Money client, for the customers who hold an Airtel wallet
 *   * the support policy — how long a ticket may take and who answers it
 *   * the guest and rogue device profiles, which are written to the routers
 *   * the RADIUS server address the routers authenticate against
 *
 * The routers themselves stay on the network page. A router is a physical
 * machine that is registered, wired and checked; it is not a setting.
 */
export default async function SettingsPage() {
  const session = await requireStaff("/dashboard/settings");

  const [mpesa, support, access, tenant, staff, nasCount, planCount] =
    await Promise.all([
      readMpesaSettings(session.tenantId),
      readSettings(session.tenantId, "support"),
      readSettings(session.tenantId, "access"),
      withTenant(session.tenantId, (tx) =>
        tx.tenant.findUnique({ where: { id: session.tenantId } }),
      ),
      withTenant(session.tenantId, (tx) =>
        tx.staffUser.findMany({
          where: { tenantId: session.tenantId },
          orderBy: { fullName: "asc" },
        }),
      ),
      withTenant(session.tenantId, (tx) => tx.nasDevice.count()),
      withTenant(session.tenantId, (tx) => tx.plan.count()),
    ]);

  const supportDoc = support as unknown as Record<string, unknown>;
  const accessDoc = access as unknown as {
    fixedGuest: { profileName: string; downloadKbps: number; uploadKbps: number; sessionTimeoutMinutes: number };
    hotspotGuest: { profileName: string; downloadKbps: number; uploadKbps: number; sessionTimeoutMinutes: number };
    rogue: { profileName: string; downloadKbps: number; uploadKbps: number; sessionTimeoutMinutes: number };
  };

  const rules = Array.isArray(supportDoc.agentRules)
    ? (supportDoc.agentRules as Array<{ keyword: string; agent: string }>)
    : [{ keyword: "all", agent: "" }];

  const sources = Array.isArray(supportDoc.sources)
    ? (supportDoc.sources as string[])
    : [];

  const mpesaConfigured = Boolean(mpesa.consumerKey && mpesa.paybill);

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
        description="Payments, support, device policy and staff"
      />

      <Card
        className="mb-4"
        title="M-Pesa"
        description="The account your customers pay into"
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
        <MpesaTillSettings
          environment={mpesa.environment}
          accountType={mpesa.accountType}
          paybill={mpesa.paybill}
          headOfficeShortCode={mpesa.headOfficeShortCode}
          storeShortCode={mpesa.storeShortCode}
          storeTillNumber={mpesa.storeTillNumber}
          consumerKey={mpesa.consumerKey}
          hasConsumerSecret={mpesa.hasConsumerSecret}
          hasPasskey={mpesa.hasPasskey}
          initiatorUsername={mpesa.initiatorUsername}
          hasInitiatorPassword={mpesa.hasInitiatorPassword}
          nominatedPhoneNumber={mpesa.nominatedPhoneNumber}
          apiVersion={mpesa.apiVersion}
          autoRegisterCallback={mpesa.autoRegisterCallback}
          consumerSecretInTheClear={secretInTheClear}
          passkeyInTheClear={passkeyInTheClear}
        />
        <p className="mt-3 text-xs text-zinc-500">
          Hotspot and fixed products pay into this one number. The consumer
          secret, the passkey and the initiator password are encrypted at rest
          with APP_ENCRYPTION_KEY and are never returned by any endpoint.
        </p>
      </Card>

      <Card
        className="mb-4"
        title="Support"
        description="How long a ticket may take, who answers it, and what is said"
      >
        <SupportSettings
          targetResolutionHours={Number(supportDoc.targetResolutionHours ?? 24)}
          firstResponseHours={Number(supportDoc.firstResponseHours ?? 2)}
          preferredAction={String(supportDoc.preferredAction ?? "ticket")}
          forwardToEmail={String(supportDoc.forwardToEmail ?? "")}
          notifyCustomerOnCreate={supportDoc.notifyCustomerOnCreate !== false}
          notifyCustomerSubject={String(supportDoc.notifyCustomerSubject ?? "")}
          notifyCustomerBody={String(supportDoc.notifyCustomerBody ?? "")}
          acknowledgeBySms={supportDoc.acknowledgeBySms !== false}
          acknowledgeSmsBody={String(supportDoc.acknowledgeSmsBody ?? "")}
          notifyAgentOnCreate={supportDoc.notifyAgentOnCreate !== false}
          notifyAgentSubject={String(supportDoc.notifyAgentSubject ?? "")}
          notifyAgentBody={String(supportDoc.notifyAgentBody ?? "")}
          notifyAgentBySms={supportDoc.notifyAgentBySms !== false}
          notifyAgentSmsBody={String(supportDoc.notifyAgentSmsBody ?? "")}
          notifyAgentOnAssignment={supportDoc.notifyAgentOnAssignment !== false}
          notifyAgentOnReassignment={supportDoc.notifyAgentOnReassignment !== false}
          reassignmentNoticeBody={String(supportDoc.reassignmentNoticeBody ?? "")}
          agentRules={rules}
          sources={sources}
        />
      </Card>

      <Card
        className="mb-4"
        title="Guest and rogue devices"
        description="The profiles for customers who have not paid, and for devices nobody has claimed"
      >
        <AccessSettings
          fixedGuest={accessDoc.fixedGuest}
          hotspotGuest={accessDoc.hotspotGuest}
          rogue={accessDoc.rogue}
        />
      </Card>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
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

        <Card
          title="RADIUS server"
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
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card
          title="Platform readiness"
          description="What is configured and what is still missing"
        >
          <dl className="space-y-2 text-sm">
            <Row label="Routers registered" value={nasCount} />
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
            re-provision a router but cannot alter what a customer is charged;
            an accountant can correct a ledger entry but cannot touch router
            credentials.
          </p>
        </Card>
      </div>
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
