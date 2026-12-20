"use client";

import Link from "next/link";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input } from "@/components/ui";
import { connectorPresence } from "@/lib/network/connector/presence";

/**
 * The router console.
 *
 * The API for registering a router, wiring it to RADIUS and verifying that
 * wiring existed and worked. Nothing in the browser called it, so a
 * customer's MikroTik still had to be written into the database by hand
 * before the platform could do anything with it.
 *
 * Everything here is an operation on a physical machine: push four settings
 * into a router, read them back, and say plainly which of the four are
 * wrong. The report is line by line rather than a single verdict, because
 * "the router is not wired" is not something an operator can act on, and
 * "the hotspot profile is not wired" is.
 *
 * Secrets are write-only. The form sends them once; the server stores them
 * encrypted and never returns them, so there is nothing here that could
 * read one back.
 *
 * The order of the steps on this screen is the order of the published
 * integration procedure, and the website says the same thing:
 *
 *   scan  ->  register  ->  apply  ->  verify  ->  test
 *
 * Scanning comes first because it is free and it changes nothing. An
 * operator who has typed the wrong address finds out before the router is
 * saved, not after.
 */

export interface NetworkDevice {
  id: string;
  name: string;
  nasName: string;
  vendor: string;
  coaPort: number;
  isActive: boolean;
  wiringStatus: string;
  lastVerifiedAt: string | null;
  ipAddress: string | null;
  radiusServerIp: string | null;
  routerUsername: string | null;
  hasRouterPassword: boolean;
  hasRadiusSecret: boolean;
  /** The Windows connector bound to this router, when there is one. */
  connector?: {
    name: string;
    version: string | null;
    status: string;
    /** A Date from the server page, a string from the JSON endpoint. */
    lastSeenAt: string | Date | null;
    canWriteAccounts: boolean;
  } | null;
}

/** One line of the wiring report. */
interface Check {
  step: string;
  ok: boolean;
  detail: string;
}

/** One change the writer made. */
interface Change {
  step: string;
  action: string;
  detail: string;
}

/** What the connection test found. */
interface TestResult {
  routeros: {
    ok: boolean;
    model?: string;
    version?: string;
    uptime?: string;
    radiusConfigured?: boolean;
    pppRadiusEnabled?: boolean;
    hotspotRadiusEnabled?: boolean;
    coaIncomingEnabled?: boolean;
    error?: string;
    durationMs: number;
  };
  radius: {
    ok: boolean;
    outcome: string;
    replyMessage?: string;
    error?: string;
    durationMs: number;
  } | null;
}

/** What a scan of a router found. */
interface ScanResult {
  ok: boolean;
  host: string;
  identity: {
    model: string | null;
    version: string | null;
    uptime: string | null;
    freeMemory: string | null;
    cpuLoad: string | null;
  } | null;
  wiring: {
    radiusClient: boolean | null;
    pppRadius: boolean;
    hotspotRadius: boolean;
    coaIncoming: boolean;
  } | null;
  sessions: Array<{
    accessType: "pppoe" | "hotspot";
    username: string | null;
    ipAddress: string | null;
    uptimeSeconds: number;
  }>;
  error: string | null;
  durationMs: number;
}

type Report =
  | { kind: "idle" }
  | { kind: "running"; deviceId: string; mode: "apply" | "verify" | "test" }
  | {
      kind: "done";
      deviceId: string;
      mode: "apply" | "verify" | "test";
      ok: boolean;
      checks: Check[];
      changes: Change[];
      error: string | null;
      test: TestResult | null;
    }
  | { kind: "failed"; deviceId: string; message: string };

export function NetworkConsole({
  devices,
  tenantRadiusServerIp,
}: {
  devices: NetworkDevice[];
  tenantRadiusServerIp: string | null;
}) {
  const router = useRouter();
  const [showForm, setShowForm] = useState(devices.length === 0);
  const [report, setReport] = useState<Report>({ kind: "idle" });

  async function wire(deviceId: string, mode: "apply" | "verify" | "test") {
    setReport({ kind: "running", deviceId, mode });

    const body = new FormData();
    body.set("nasDeviceId", deviceId);
    body.set("mode", mode === "test" ? "verify" : mode);

    try {
      const response = await fetch(
        mode === "test" ? "/api/network/test" : "/api/network/apply",
        { method: "POST", body },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        ok?: boolean;
        checks?: Check[];
        changes?: Change[];
        routeros?: TestResult["routeros"];
        radius?: TestResult["radius"];
      };

      if (!response.ok) {
        setReport({
          kind: "failed",
          deviceId,
          message: payload.error ?? "The request did not succeed.",
        });
        return;
      }

      setReport({
        kind: "done",
        deviceId,
        mode,
        ok: Boolean(payload.ok),
        checks: payload.checks ?? [],
        changes: payload.changes ?? [],
        error: null,
        test:
          mode === "test"
            ? {
                routeros: payload.routeros ?? {
                  ok: false,
                  error: "no result",
                  durationMs: 0,
                },
                radius: payload.radius ?? null,
              }
            : null,
      });

      // The verdict is stored on the router row, so the table is re-read to
      // show it. The page is a server component, so this is the only way to
      // pick up what the apply just wrote.
      router.refresh();
    } catch {
      setReport({
        kind: "failed",
        deviceId,
        message: "The platform could not be reached. Check the server and try again.",
      });
    }
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Routers</h2>
          <p className="mt-0.5 text-xs text-zinc-500">
            Register a MikroTik. If you run a RADIUS server, wire it up and
            check that the wiring took. Without one, the router keeps its own
            accounts and needs none of this.
          </p>
        </div>
        <Button
          variant={showForm ? "secondary" : "primary"}
          onClick={() => setShowForm((v) => !v)}
        >
          {showForm ? "Close" : "Register a router"}
        </Button>
      </div>

      {showForm && (
        <div className="mb-5 rounded-panel border border-zinc-800 bg-zinc-900 p-4">
          <RegisterRouterForm
            tenantRadiusServerIp={tenantRadiusServerIp}
            onRegistered={() => {
              setShowForm(false);
              router.refresh();
            }}
          />
        </div>
      )}

      {report.kind === "done" && (
        <div className="mb-4 rounded-panel border border-zinc-800 bg-zinc-900 p-4">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-zinc-100">
              {report.mode === "apply"
                ? "Wiring applied"
                : report.mode === "verify"
                  ? "Wiring checked"
                  : "Connection tested"}
              {report.ok ? " — the router is wired" : " — not fully wired"}
            </p>
            <button
              type="button"
              onClick={() => setReport({ kind: "idle" })}
              className="text-xs text-zinc-500 hover:text-zinc-300"
            >
              dismiss
            </button>
          </div>

          {report.test && (
            <div className="mt-3 space-y-1 text-xs">
              <p className="text-zinc-400">
                <span
                  className={report.test.routeros.ok ? "text-emerald-400" : "text-rose-500"}
                >
                  {report.test.routeros.ok ? "ok" : "failed"}
                </span>{" "}
                <span className="text-zinc-400">RouterOS API</span>
                <span className="text-zinc-500">
                  {report.test.routeros.ok
                    ? ` — ${report.test.routeros.model ?? "router"} on ${report.test.routeros.version ?? "unknown version"}, up ${report.test.routeros.uptime ?? "?"}`
                    : ` — ${report.test.routeros.error ?? "could not log in"}`}
                </span>
              </p>
              {report.test.radius ? (
                <p className="text-zinc-400">
                  <span
                    className={report.test.radius.ok ? "text-emerald-400" : "text-rose-500"}
                  >
                    {report.test.radius.ok ? "ok" : report.test.radius.outcome}
                  </span>{" "}
                  <span className="text-zinc-400">RADIUS access request</span>
                  <span className="text-zinc-500">
                    {report.test.radius.ok
                      ? ` — ${report.test.radius.replyMessage ?? "accepted"}`
                      : ` — ${report.test.radius.error ?? report.test.radius.outcome}`}
                  </span>
                </p>
              ) : (
                <p className="text-zinc-500">
                  No RADIUS access request was made — give a test subscriber&apos;s
                  username and password to check the path end to end.
                </p>
              )}
            </div>
          )}

          {report.changes.length > 0 && (
            <ul className="mt-3 space-y-1 text-xs">
              {report.changes.map((c, i) => (
                <li key={i} className="flex gap-2">
                  <span
                    className={
                      c.action === "failed"
                        ? "text-rose-500"
                        : c.action === "unchanged"
                          ? "text-zinc-500"
                          : "text-emerald-400"
                    }
                  >
                    {c.action}
                  </span>
                  <span className="text-zinc-400">{c.step}</span>
                  <span className="text-zinc-500">{c.detail}</span>
                </li>
              ))}
            </ul>
          )}

          <ul className="mt-3 space-y-1 text-xs">
            {report.checks.map((c, i) => (
              <li key={i} className="flex gap-2">
                <span className={c.ok ? "text-emerald-400" : "text-rose-500"}>
                  {c.ok ? "ok" : "not set"}
                </span>
                <span className="text-zinc-400">{c.step}</span>
                <span className="text-zinc-500">{c.detail}</span>
              </li>
            ))}
          </ul>

          {/* The router is wired and saved. The next step is the work. */}
          {report.ok && report.mode !== "test" && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 pt-3">
              <p className="text-xs text-zinc-500">
                Saved. The platform keeps this wiring whether or not anyone is
                signed in.
              </p>
              <Link
                href="/dashboard"
                className="rounded-panel bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
              >
                Continue to the dashboard
              </Link>
            </div>
          )}
        </div>
      )}

      {report.kind === "failed" && (
        <div className="mb-4 rounded-panel border border-rose-500/30 bg-rose-500/10 p-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-rose-400">{report.message}</p>
            <button
              type="button"
              onClick={() => setReport({ kind: "idle" })}
              className="text-xs text-zinc-500 hover:text-zinc-300"
            >
              dismiss
            </button>
          </div>
        </div>
      )}

      {devices.length === 0 ? (
        <div className="rounded-panel border border-dashed border-zinc-700 bg-zinc-900/50 px-5 py-10 text-center">
          <p className="text-sm font-medium text-zinc-200">No routers registered</p>
          <p className="mt-1 text-xs text-zinc-500">Register or discover a MikroTik to start managing network access.</p>
        </div>
      ) : (
        <>
          <ul className="space-y-3 md:hidden">
            {devices.map((d) => (
              <li key={d.id} className="rounded-panel border border-zinc-800 bg-zinc-900 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-zinc-100">{d.name}</p>
                    <p className="mt-1 break-all font-mono text-[12px] text-zinc-500">{d.ipAddress ?? d.nasName}</p>
                    <p className="mt-1 text-[11px] text-zinc-600">{d.nasName}</p>
                  </div>
                  <WiringStatus
                    status={d.wiringStatus}
                    lastVerifiedAt={d.lastVerifiedAt}
                  />
                </div>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-zinc-800 pt-3 text-[12px]">
                  <span className={d.hasRouterPassword ? "text-emerald-400" : "text-amber-400"}>
                    {d.hasRouterPassword ? "RouterOS credentials saved" : "RouterOS credentials missing"}
                  </span>
                  <span className={d.hasRadiusSecret ? "text-emerald-400" : "text-amber-400"}>
                    {d.hasRadiusSecret ? "RADIUS secret saved" : "RADIUS secret missing"}
                  </span>
                </div>
                {d.lastVerifiedAt && (
                  <p className="mt-2 text-[11px] text-zinc-600">
                    Last verified {new Date(d.lastVerifiedAt).toISOString().slice(0, 16).replace("T", " ")}
                  </p>
                )}
                <ConnectorStatus connector={d.connector} />
                <div className="mt-4 grid grid-cols-3 gap-2">
                  <Button variant="primary" disabled={report.kind === "running"} onClick={() => wire(d.id, "apply")}>
                    {report.kind === "running" && report.deviceId === d.id ? "Working…" : "Apply"}
                  </Button>
                  <Button variant="secondary" disabled={report.kind === "running"} onClick={() => wire(d.id, "verify")}>Verify</Button>
                  <Button variant="ghost" disabled={report.kind === "running"} onClick={() => wire(d.id, "test")}>Test</Button>
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-hidden rounded-panel border border-zinc-800 md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-zinc-800 bg-zinc-900 text-xs uppercase tracking-wide text-zinc-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Router</th>
                  <th className="px-3 py-2 font-medium">Address</th>
                  <th className="px-3 py-2 font-medium">Credentials</th>
                  <th className="px-3 py-2 font-medium">Wiring</th>
                  <th className="px-3 py-2 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {devices.map((d) => (
                  <tr key={d.id}>
                    <td className="px-3 py-2">
                      <div className="text-zinc-200">{d.name}</div>
                      <div className="font-mono text-[12px] text-zinc-500">{d.nasName}</div>
                    </td>
                    <td className="px-3 py-2 font-mono text-xs text-zinc-400">{d.ipAddress ?? d.nasName}</td>
                    <td className="px-3 py-2 text-xs text-zinc-400">
                      {d.hasRouterPassword ? <span className="text-emerald-400">RouterOS</span> : <span className="text-zinc-500">RouterOS missing</span>}
                      {d.hasRadiusSecret ? <span className="ml-2 text-emerald-400">secret</span> : <span className="ml-2 text-zinc-500">secret missing</span>}
                    </td>
                    <td className="px-3 py-2">
                      <WiringStatus
                        status={d.wiringStatus}
                        lastVerifiedAt={d.lastVerifiedAt}
                      />
                      {d.lastVerifiedAt && <div className="mt-0.5 font-mono text-[12px] text-zinc-500">{new Date(d.lastVerifiedAt).toISOString().slice(0, 16).replace("T", " ")}</div>}
                      <ConnectorStatus connector={d.connector} />
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-2">
                        <Button variant="primary" disabled={report.kind === "running"} onClick={() => wire(d.id, "apply")}>
                          {report.kind === "running" && report.deviceId === d.id ? "Working…" : "Apply"}
                        </Button>
                        <Button variant="secondary" disabled={report.kind === "running"} onClick={() => wire(d.id, "verify")}>Verify</Button>
                        <Button variant="ghost" disabled={report.kind === "running"} onClick={() => wire(d.id, "test")}>Test</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <LiveSessions />

      <RadiusAccessTest devices={devices} />
    </>
  );
}

/**
 * The connector a router is written through, and whether it can write a
 * local account at all. An old connector is the difference between "Tenvik
 * is broken" and "Tenvik needs an update", and the operator should read the
 * second sentence before they add a subscriber, not after.
 */
function ConnectorStatus({
  connector,
}: {
  connector?: NetworkDevice["connector"];
}) {
  if (!connector) return null;
  const version = connector.version ?? "unknown version";
  // A connector that has not checked in recently is offline, whatever the
  // stored status column says.
  const presence = connectorPresence(connector);
  if (presence !== "online") {
    return (
      <p className="mt-1 text-[11px] text-amber-400">
        {connector.name} is {presence}
        {connector.lastSeenAt
          ? ` — last check-in ${new Date(connector.lastSeenAt).toLocaleString()}`
          : " — it has not checked in yet"}
        . Run the Tenvik Windows service on this site&apos;s network.
      </p>
    );
  }

  return connector.canWriteAccounts ? (
    <p className="mt-1 text-[11px] text-zinc-500">
      {connector.name} {version} — can write local accounts
    </p>
  ) : (
    <p className="mt-1 text-[11px] text-amber-400">
      {connector.name} {version} — update needed. Writing local accounts needs
      1.3.0 or later.
    </p>
  );
}

function WiringStatus({
  status,
  lastVerifiedAt,
}: {
  status: string;
  lastVerifiedAt?: string | null;
}) {
  // "broken" covers two different things. If a check or an apply has run,
  // the router was wired once and now fails: that is a failure, and it is
  // red. If nothing ever ran, the operator is on local accounts and no
  // RADIUS server is set: that is not a fault, so it stays grey.
  const key =
    status === "broken" ? (lastVerifiedAt ? "failed" : "unset") : status;
  const map: Record<string, { label: string; className: string }> = {
    wired: { label: "wired", className: "border-emerald-500/20 bg-emerald-500/10 text-emerald-400" },
    failed: { label: "wiring failed", className: "border-rose-500/20 bg-rose-500/10 text-rose-500" },
    unset: { label: "RADIUS not set", className: "border-zinc-700 bg-zinc-800/60 text-zinc-400" },
    unknown: { label: "not checked", className: "border-zinc-700 bg-zinc-800/60 text-zinc-400" },
  };
  const s = map[key] ?? map.unknown!;
  return (
    <span className={`rounded-full border px-2 py-0.5 text-[11px] ${s.className}`}>
      {s.label}
    </span>
  );
}

/**
 * The registration form.
 *
 * The RADIUS shared secret is entered once and never shown again. The
 * platform stores it encrypted and the API never returns it, so there is
 * nothing to write down and nothing to read back.
 *
 * The form scans before it registers. The scan uses the same address and the
 * same RouterOS credentials the registration will use, so an operator who
 * typed the wrong address finds out immediately — and the scan changes
 * nothing on the router, so it is safe to run as often as they like.
 */
function RegisterRouterForm({
  tenantRadiusServerIp,
  onRegistered,
}: {
  tenantRadiusServerIp: string | null;
  onRegistered: () => void;
}) {
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });
  const [scan, setScan] = useState<
    | { kind: "idle" }
    | { kind: "scanning" }
    | { kind: "done"; result: ScanResult }
  >({ kind: "idle" });

  /** Read the address and the RouterOS credentials out of the form. */
  function credentials(form: HTMLFormElement) {
    const data = new FormData(form);
    return {
      host: String(data.get("nasName") ?? "").trim(),
      username: String(data.get("routerUsername") ?? "").trim(),
      password: String(data.get("routerPassword") ?? ""),
      radiusIp: String(data.get("radiusServerIp") ?? "").trim(),
    };
  }

  /** Scan the router. Changes nothing; reports what it finds. */
  async function runScan(form: HTMLFormElement): Promise<ScanResult | null> {
    const { host, username, password, radiusIp } = credentials(form);

    if (!host || !username || !password) {
      setState({
        kind: "error",
        message:
          "The address, the RouterOS username and the RouterOS password are all needed before the router can be scanned.",
      });
      return null;
    }

    setScan({ kind: "scanning" });

    try {
      const response = await fetch("/api/network/probe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ host, username, password, radiusIp }),
      });
      const payload = (await response.json().catch(() => ({}))) as
        | ScanResult
        | { error?: string };

      if (!response.ok || !("ok" in payload)) {
        setScan({ kind: "idle" });
        setState({
          kind: "error",
          message:
            (payload as { error?: string }).error ??
            "The router could not be scanned.",
        });
        return null;
      }

      setScan({ kind: "done", result: payload });
      return payload;
    } catch {
      setScan({ kind: "idle" });
      setState({
        kind: "error",
        message:
          "The platform could not be reached. Check the server and try again.",
      });
      return null;
    }
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;

    setState({ kind: "saving" });

    // Never register a router that has not been reached. The scan is the
    // cheapest possible way to find out that the address is wrong.
    if (scan.kind !== "done") {
      const result = await runScan(form);
      if (!result) return;
      if (!result.ok) {
        setState({
          kind: "error",
          message:
            result.error ??
            "The router could not be reached, so it has not been registered.",
        });
        return;
      }
    }

    const data = new FormData(form);

    try {
      const response = await fetch("/api/network/devices", {
        method: "POST",
        body: data,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };

      if (!response.ok) {
        setState({
          kind: "error",
          message: payload.error ?? "The router could not be registered.",
        });
        return;
      }

      form.reset();
      onRegistered();
    } catch {
      setState({
        kind: "error",
        message:
          "The platform could not be reached. Check the server and try again.",
      });
    }
  }

  return (
    <form onSubmit={onSubmit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="Name"
          name="name"
          required
          placeholder="Edge PPPoE 01"
        />
        <Input
          label="Address"
          name="nasName"
          required
          placeholder="192.0.2.2"
          hint="The router's IP address or hostname."
        />
        <Input
          label="RouterOS username"
          name="routerUsername"
          placeholder="admin"
          hint="Leave blank to use the deployment's default."
        />
        <Input
          label="RouterOS password"
          name="routerPassword"
          type="password"
          hint="Stored encrypted. Never shown again."
        />
        <Input
          label="RADIUS shared secret"
          name="radiusSecret"
          type="password"
          hint="Must match the router's RADIUS client secret."
        />
        <Input
          label="RADIUS server"
          name="radiusServerIp"
          defaultValue={tenantRadiusServerIp ?? ""}
          placeholder="192.0.2.1"
          hint="Leave blank to use the operator's default."
        />
        <Input
          label="CoA port"
          name="coaPort"
          type="number"
          defaultValue={3799}
        />
      </div>

      {scan.kind === "done" && <ScanReport result={scan.result} />}

      {state.kind === "error" && (
        <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          {state.message}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          disabled={scan.kind === "scanning"}
          onClick={(event) => {
            const form = event.currentTarget.form;
            if (form) void runScan(form);
          }}
        >
          {scan.kind === "scanning" ? "Scanning…" : "Scan the router"}
        </Button>
        <Button type="submit" disabled={state.kind === "saving"}>
          {state.kind === "saving" ? "Registering…" : "Register router"}
        </Button>
        <p className="text-[12px] text-zinc-500">
          Scanning reads the router and changes nothing. Registering saves it
          against your workspace; use Apply to push the RADIUS settings to
          it.
        </p>
      </div>
    </form>
  );
}

/** What a scan found, laid out as a short report. */
function ScanReport({ result }: { result: ScanResult }) {
  if (!result.ok) {
    return (
      <div className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 p-3 text-xs">
        <p className="text-rose-400">
          The router was not reached, so it has not been registered.
        </p>
        <p className="mt-1 text-zinc-400">{result.error}</p>
      </div>
    );
  }

  const wiring = result.wiring;
  const live = result.sessions.length;

  return (
    <div className="mt-3 rounded-panel border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs">
      <p className="text-emerald-400">
        {result.identity?.model ?? "Router"} on{" "}
        {result.identity?.version ?? "an unknown version"} — reached in{" "}
        {result.durationMs} ms.
      </p>

      <ul className="mt-2 space-y-1 text-zinc-400">
        <li>
          <span className={wiring?.radiusClient ? "text-emerald-400" : "text-zinc-500"}>
            {wiring?.radiusClient === null
              ? "not checked"
              : wiring?.radiusClient
                ? "ok"
                : "not set"}
          </span>{" "}
          <span className="text-zinc-400">RADIUS client points at the server</span>
        </li>
        <li>
          <span className={wiring?.pppRadius ? "text-emerald-400" : "text-rose-500"}>
            {wiring?.pppRadius ? "ok" : "not set"}
          </span>{" "}
          <span className="text-zinc-400">PPPoE authenticates against RADIUS</span>
        </li>
        <li>
          <span className={wiring?.hotspotRadius ? "text-emerald-400" : "text-rose-500"}>
            {wiring?.hotspotRadius ? "ok" : "not set"}
          </span>{" "}
          <span className="text-zinc-400">Hotspot authenticates against RADIUS</span>
        </li>
        <li>
          <span className={wiring?.coaIncoming ? "text-emerald-400" : "text-rose-500"}>
            {wiring?.coaIncoming ? "ok" : "not set"}
          </span>{" "}
          <span className="text-zinc-400">The router accepts CoA from the platform</span>
        </li>
        <li>
          <span className="text-zinc-500">{live}</span>{" "}
          <span className="text-zinc-400">
            live {live === 1 ? "session" : "sessions"} on the router right now
          </span>
        </li>
      </ul>

      <p className="mt-2 text-zinc-500">
        Nothing was changed. Use Apply to write the four settings.
      </p>
    </div>
  );
}

/**
 * The live session view.
 *
 * It reads the routers themselves, not the database, so it answers "who is on
 * the network right now?" rather than "what did the last billing cycle
 * record?".
 */
function LiveSessions() {
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "loading" }
    | { kind: "error"; message: string }
    | {
        kind: "done";
        routers: Array<{
          id: string;
          name: string;
          ok: boolean;
          error: string | null;
          identity: { model: string | null; version: string | null } | null;
          sessions: Array<{
            accessType: "pppoe" | "hotspot";
            username: string | null;
            ipAddress: string | null;
            uptimeSeconds: number;
            bytesIn: string;
            bytesOut: string;
          }>;
        }>;
      }
  >({ kind: "idle" });

  async function scan() {
    setState({ kind: "loading" });
    try {
      const response = await fetch("/api/network/sessions");
      const payload = (await response.json().catch(() => ({}))) as {
        routers?: Array<{
          id: string;
          name: string;
          ok: boolean;
          error: string | null;
          identity: { model: string | null; version: string | null } | null;
          sessions: Array<{
            accessType: "pppoe" | "hotspot";
            username: string | null;
            ipAddress: string | null;
            uptimeSeconds: number;
            bytesIn: string;
            bytesOut: string;
          }>;
        }>;
        error?: string;
      };

      if (!response.ok || !payload.routers) {
        setState({
          kind: "error",
          message: payload.error ?? "The routers could not be scanned.",
        });
        return;
      }

      setState({ kind: "done", routers: payload.routers });
    } catch {
      setState({
        kind: "error",
        message:
          "The platform could not be reached. Check the server and try again.",
      });
    }
  }

  return (
    <div className="mt-4 rounded-panel border border-zinc-800 bg-zinc-900 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-100">Live sessions</h3>
          <p className="mt-0.5 text-xs text-zinc-500">
            Read off the routers themselves — who is connected right now, on
            PPPoE and on hotspot.
          </p>
        </div>
        <Button
          variant="secondary"
          disabled={state.kind === "loading"}
          onClick={() => void scan()}
        >
          {state.kind === "loading" ? "Scanning…" : "Scan live sessions"}
        </Button>
      </div>

      {state.kind === "error" && (
        <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          {state.message}
        </p>
      )}

      {state.kind === "done" && (
        <div className="mt-3 space-y-3">
          {state.routers.length === 0 && (
            <p className="text-xs text-zinc-500">
              No routers are registered, so there is nothing to scan.
            </p>
          )}
          {state.routers.map((router) => (
            <div key={router.id}>
              <p className="text-xs text-zinc-300">
                {router.name}
                {router.identity?.model && (
                  <span className="text-zinc-500"> — {router.identity.model}</span>
                )}
              </p>
              {!router.ok ? (
                <p className="mt-1 text-xs text-rose-500">
                  {router.error ?? "The router could not be reached."}
                </p>
              ) : router.sessions.length === 0 ? (
                <p className="mt-1 text-xs text-zinc-500">
                  No live sessions on this router.
                </p>
              ) : (
                <table className="mt-1 w-full text-left text-xs">
                  <thead className="text-zinc-500">
                    <tr>
                      <th className="py-1 font-medium">Type</th>
                      <th className="py-1 font-medium">User</th>
                      <th className="py-1 font-medium">Address</th>
                      <th className="py-1 font-medium">Up</th>
                      <th className="py-1 font-medium">In / out</th>
                    </tr>
                  </thead>
                  <tbody className="text-zinc-400">
                    {router.sessions.map((session, i) => (
                      <tr key={i}>
                        <td className="py-0.5">{session.accessType}</td>
                        <td className="py-0.5">{session.username ?? "—"}</td>
                        <td className="py-0.5 font-mono">
                          {session.ipAddress ?? "—"}
                        </td>
                        <td className="py-0.5 font-mono">
                          {formatUptime(session.uptimeSeconds)}
                        </td>
                        <td className="py-0.5 font-mono">
                          {formatBytes(session.bytesIn)} /{" "}
                          {formatBytes(session.bytesOut)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The RADIUS access test.
 *
 * The RouterOS test proves the platform can reach the router. This proves the
 * other half of the chain: that the RADIUS server will actually accept a
 * subscriber. A real Access-Request is sent to the server with a username
 * and a password, and the reply comes back — accepted, rejected, or timed
 * out — which is the only answer that settles whether authentication works
 * end to end.
 *
 * The credentials are used for one request and dropped. They are never
 * stored, and they are not the subscriber's real password unless the
 * operator types it deliberately.
 */
function RadiusAccessTest({ devices }: { devices: NetworkDevice[] }) {
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "running" }
    | { kind: "error"; message: string }
    | { kind: "done"; result: TestResult }
  >({ kind: "idle" });

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);

    const nasDeviceId = String(data.get("nasDeviceId") ?? "");
    const username = String(data.get("testUsername") ?? "").trim();
    const password = String(data.get("testPassword") ?? "");

    if (!nasDeviceId || !username || !password) {
      setState({
        kind: "error",
        message:
          "A router, a username and a password are all needed for the access request.",
      });
      return;
    }

    setState({ kind: "running" });

    try {
      const response = await fetch("/api/network/test", {
        method: "POST",
        body: data,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        routeros?: TestResult["routeros"];
        radius?: TestResult["radius"];
      };

      if (!response.ok) {
        setState({
          kind: "error",
          message: payload.error ?? "The test did not succeed.",
        });
        return;
      }

      setState({
        kind: "done",
        result: {
          routeros: payload.routeros ?? {
            ok: false,
            error: "no result",
            durationMs: 0,
          },
          radius: payload.radius ?? null,
        },
      });
    } catch {
      setState({
        kind: "error",
        message:
          "The platform could not be reached. Check the server and try again.",
      });
    }
  }

  if (devices.length === 0) return null;

  return (
    <div className="mt-4 rounded-panel border border-zinc-800 bg-zinc-900 p-4">
      <h3 className="text-sm font-semibold text-zinc-100">
        Test a subscriber&apos;s access
      </h3>
      <p className="mt-0.5 text-xs text-zinc-500">
        Sends a real RADIUS access request to your server, the same one the
        router would send. Use it to confirm that the secret matches and that
        a subscriber can authenticate.
      </p>

      <form onSubmit={onSubmit} className="mt-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="mb-1 block text-[13px] text-zinc-500">
              Router
            </span>
            <select
              name="nasDeviceId"
              className="w-full rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 focus-ring-console focus:border-emerald-600/60"
            >
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <Input label="Username" name="testUsername" placeholder="acc0001" />
          <Input
            label="Password"
            name="testPassword"
            type="password"
            placeholder="the subscriber's password"
          />
        </div>

        {state.kind === "error" && (
          <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
            {state.message}
          </p>
        )}

        {state.kind === "done" && state.result.radius && (
          <div className="mt-3 space-y-1 rounded-panel border border-zinc-800 p-3 text-xs">
            <p>
              <span
                className={state.result.radius.ok ? "text-emerald-400" : "text-rose-500"}
              >
                {state.result.radius.ok
                  ? "accepted"
                  : state.result.radius.outcome}
              </span>{" "}
              <span className="text-zinc-400">RADIUS access request</span>
              <span className="text-zinc-500">
                {state.result.radius.ok
                  ? ` — ${state.result.radius.replyMessage ?? "accepted"}`
                  : ` — ${state.result.radius.error ?? state.result.radius.outcome}`}
              </span>
            </p>
            <p>
              <span
                className={state.result.routeros.ok ? "text-emerald-400" : "text-rose-500"}
              >
                {state.result.routeros.ok ? "ok" : "failed"}
              </span>{" "}
              <span className="text-zinc-400">RouterOS API</span>
              <span className="text-zinc-500">
                {state.result.routeros.ok
                  ? ` — ${state.result.routeros.model ?? "router"} on ${state.result.routeros.version ?? "unknown version"}`
                  : ` — ${state.result.routeros.error ?? "could not log in"}`}
              </span>
            </p>
          </div>
        )}

        <div className="mt-3 flex items-center gap-3">
          <Button type="submit" disabled={state.kind === "running"}>
            {state.kind === "running" ? "Testing…" : "Send the request"}
          </Button>
          <p className="text-[12px] text-zinc-500">
            The password is used for one request and dropped. It is never
            stored.
          </p>
        </div>
      </form>
    </div>
  );
}

/** Seconds as "1h 04m". */
function formatUptime(seconds: number): string {  if (!Number.isFinite(seconds) || seconds <= 0) return "0s";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `${minutes}m ${String(rest).padStart(2, "0")}s`;
  return `${rest}s`;
}

/** A byte count as "12.4 MB". */
function formatBytes(value: string): string {
  const bytes = Number.parseInt(value, 10);
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}
