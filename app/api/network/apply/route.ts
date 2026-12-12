import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { nasTargetsFrom } from "@/lib/network/nas";
import { RouterOsClient } from "@/lib/network/routeros";
import { radiusServicesForNas } from "@/lib/network/radius-services";
import { wireRadiusThroughConnector } from "@/lib/network/connector/wiring";

/**
 * Wire a router to the RADIUS server, and say whether it worked.
 *
 * This is the step that was missing. The platform could read a router's
 * RADIUS configuration and report on it, but it could never change it, so
 * every customer's MikroTik was configured by hand in WinBox and the
 * platform only found out whether it had been done correctly afterwards.
 *
 * The write is idempotent. Running it on a router that is already wired
 * changes nothing and says "unchanged", so an operator can run it as often
 * as they like.
 */
export async function POST(req: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const form = await req.formData();
  const nasDeviceId = form.get("nasDeviceId");
  if (typeof nasDeviceId !== "string" || nasDeviceId.length === 0) {
    return json({ error: "which router?" }, { status: 400 });
  }

  // "apply" writes the four settings and then reads them back. "verify"
  // only reads them back. An operator who wants to know whether a router is
  // wired should not have to change it to find out.
  const mode = form.get("mode") === "verify" ? "verify" : "apply";

  const tenantId = session.tenantId;

  const row = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { id: nasDeviceId, tenantId },
      select: {
        id: true,
        name: true,
        nasName: true,
        radiusSecret: true,
        routerUsername: true,
        routerPassword: true,
        ipAddress: true,
        coaPort: true,
        vendor: true,
        radiusServerIp: true,
      },
    }),
  );

  if (!row) {
    return json({ error: "that router is not registered" }, { status: 404 });
  }

  const tenant = await withTenant(tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: tenantId },
      select: { radiusServerIp: true },
    }),
  );

  const serverIp = row.radiusServerIp ?? tenant?.radiusServerIp ?? null;
  if (!serverIp) {
    return json(
      {
        error:
          "no RADIUS server is configured for this operator. Set one on the network page, or on the router itself.",
      },
      { status: 400 },
    );
  }

  const services = await radiusServicesForNas(tenantId, row.id);

  // Prefer the site connector when the router is bound to one. A router on
  // a private LAN cannot be reached from the cloud, so the direct socket
  // path below would only ever time out for it.
  const connectorOutcome = await wireRadiusThroughConnector({
    tenantId,
    nasDeviceId: row.id,
    serverIp,
    secret: row.radiusSecret ?? "",
    coaPort: row.coaPort,
    services,
  }).catch((err) => ({
    status: "failed" as const,
    detail: err instanceof Error ? err.message : String(err),
  }));

  if (connectorOutcome.status !== "unmanaged") {
    const wired = connectorOutcome.status === "applied";
    // A queued request is not a failed wiring. Leave the stored verdict as
    // it is until the connector reports a result, so a slow connector does
    // not turn a working router into a broken one.
    if (connectorOutcome.status !== "pending") {
      await withTenant(tenantId, (tx) =>
        tx.nasDevice.update({
          where: { id: row.id },
          data: {
            wiringStatus: wired ? "wired" : "broken",
            lastVerifiedAt: new Date(),
          },
        }),
      );
    }
    return json({
      device: { id: row.id, name: row.name, host: row.ipAddress ?? row.nasName },
      mode,
      serverIp,
      ok: wired,
      changes: ("changes" in connectorOutcome ? connectorOutcome.changes : [])?.map((c: string) => ({ step: c, action: "updated", detail: "" })) ?? [],
      checks: [],
      error:
        connectorOutcome.status === "failed"
          ? connectorOutcome.detail
          : connectorOutcome.status === "pending"
            ? connectorOutcome.detail
            : null,
      connector: true,
    });
  }

  const target = nasTargetsFrom([row], tenantId)[0]!;

  if (!row.radiusSecret) {
    return json(
      { error: "no shared secret is configured for this router" },
      { status: 400 },
    );
  }
  if (!target.secret) {
    return json(
      {
        error:
          "the shared secret for this router could not be read. It was probably saved with a different APP_ENCRYPTION_KEY.",
        detail: target.secretError ?? null,
      },
      { status: 400 },
    );
  }

  // The router's own credentials, or the environment ones for a router
  // that was registered before the platform stored them.
  const username = target.routerUsername ?? process.env.ROUTEROS_USER ?? null;
  const password = target.routerPassword ?? process.env.ROUTEROS_PASSWORD ?? null;
  if (!username || !password) {
    return json(
      {
        error:
          "no RouterOS credentials are available for this router. Set them on the router, or set ROUTEROS_USER and ROUTEROS_PASSWORD.",
      },
      { status: 400 },
    );
  }

  const host = row.ipAddress ?? row.nasName;
  const client = new RouterOsClient({
    host,
    username,
    password,
    timeoutMs: 10000,
  });

  let changes: Awaited<ReturnType<RouterOsClient["configureRadius"]>> = [];
  let firewallChanges: Awaited<
    ReturnType<RouterOsClient["configureFirewallAndNat"]>
  > = [];
  let checks: Awaited<ReturnType<RouterOsClient["verifyRadiusWiring"]>> = [];
  let firewallChecks: Awaited<
    ReturnType<RouterOsClient["verifyFirewallAndNat"]>
  > = [];
  let failure: string | null = null;
  try {
    await client.login();
    if (mode === "apply") {
      changes = await client.configureRadius({
        serverIp,
        secret: target.secret,
        coaPort: row.coaPort,
        services,
      });
      // Firewall and NAT are reported alongside the RADIUS wiring, but a
      // failure there does not mean the router is broken: RADIUS auth is
      // the core contract. So isolate them: an exception here must not set
      // the top-level `failure` that marks the router broken.
      try {
        firewallChanges = await client.configureFirewallAndNat({
          serverIp,
          coaPort: row.coaPort,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        firewallChanges = [
          {
            step: "firewall/NAT",
            action: "failed",
            detail: msg,
          } as (typeof firewallChanges)[number],
        ];
      }
    }
    checks = await client.verifyRadiusWiring({
      serverIp,
      coaPort: row.coaPort,
      services,
    });
    try {
      firewallChecks = await client.verifyFirewallAndNat({
        serverIp,
        coaPort: row.coaPort,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      firewallChecks = [
        {
          step: "firewall/NAT",
          ok: false,
          detail: msg,
        } as (typeof firewallChecks)[number],
      ];
    }
  } catch (err) {
    const base = err instanceof Error ? err.message : String(err);
    // The router is reachable only through the Main site connector when it
    // sits on a private LAN. A timeout here means the platform tried to
    // open a socket to the router's address directly from the cloud.
    failure = /timed out/i.test(base)
      ? `${base} — the router did not answer from the cloud. If it is on a private LAN, run the wiring through the Main site connector instead of a direct connection.`
      : base;
  } finally {
    client.close();
  }

  // Merge firewall/NAT results into the main report.
  const allChanges = [...changes, ...firewallChanges];
  const allChecks = [...checks, ...firewallChecks];

  // Firewall and NAT are reported alongside the RADIUS wiring, but a
  // failure there does not mean the router is broken: RADIUS auth is the
  // core contract. So the verdict follows the RADIUS checks only.
  const wired = failure === null && checks.every((c) => c.ok);

  // The verdict is stored so the network page can show it without asking
  // every router, on every page load, whether it is still wired.
  await withTenant(tenantId, (tx) =>
    tx.nasDevice.update({
      where: { id: row.id },
      data: {
        wiringStatus: failure ? "broken" : wired ? "wired" : "broken",
        lastVerifiedAt: new Date(),
      },
    }),
  );

  // The verdict is worth a row in the log: "the operator wired the router
  // and it came back broken" is a fact an operator will want to find
  // later, and the platform analytics counts it.
  await audit(
    auditContext(session, req),
    wired ? "router.wired" : "router.wire_failed",
    "nas_device",
    row.id,
    {
      after: {
        host,
        serverIp,
        mode,
        ok: wired,
        error: failure,
        checks: checks.map((c) => ({ step: c.step, ok: c.ok })),
      },
    },
  );

  return json({
    device: { id: row.id, name: row.name, host },
    mode,
    serverIp,
    ok: wired,
    changes: allChanges,
    checks: allChecks,
    error: failure,
  });
}
