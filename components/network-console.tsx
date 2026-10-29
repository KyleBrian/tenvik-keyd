"use client";

import Link from "next/link";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input } from "@/components/ui";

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

type Report =
  | { kind: "idle" }
  | { kind: "running"; deviceId: string; mode: "apply" | "verify" }
  | { kind: "done"; deviceId: string; mode: "apply" | "verify"; ok: boolean; checks: Check[]; changes: Change[]; error: string | null }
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

  async function wire(deviceId: string, mode: "apply" | "verify") {
    setReport({ kind: "running", deviceId, mode });

    const body = new FormData();
    body.set("nasDeviceId", deviceId);
    body.set("mode", mode);

    try {
      const response = await fetch("/api/network/apply", {
        method: "POST",
        body,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        ok?: boolean;
        checks?: Check[];
        changes?: Change[];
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
            Register a MikroTik, wire it to the FreeRADIUS server, and check
            that the wiring took.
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
        <div className="mb-5 rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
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
        <div className="mb-4 rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-zinc-100">
              {report.mode === "apply" ? "Wiring applied" : "Wiring checked"}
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

          {report.changes.length > 0 && (
            <ul className="mt-3 space-y-1 text-xs">
              {report.changes.map((c, i) => (
                <li key={i} className="flex gap-2">
                  <span
                    className={
                      c.action === "failed"
                        ? "text-rose-400"
                        : c.action === "unchanged"
                          ? "text-zinc-500"
                          : "text-emerald-400"
                    }
                  >
                    {c.action}
                  </span>
                  <span className="text-zinc-400">{c.step}</span>
                  <span className="text-zinc-600">{c.detail}</span>
                </li>
              ))}
            </ul>
          )}

          <ul className="mt-3 space-y-1 text-xs">
            {report.checks.map((c, i) => (
              <li key={i} className="flex gap-2">
                <span className={c.ok ? "text-emerald-400" : "text-rose-400"}>
                  {c.ok ? "ok" : "not set"}
                </span>
                <span className="text-zinc-400">{c.step}</span>
                <span className="text-zinc-600">{c.detail}</span>
              </li>
            ))}
          </ul>

          {/* The router is wired and saved. The next step is the work. */}
          {report.ok && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 pt-3">
              <p className="text-xs text-zinc-500">
                Saved. The platform keeps this wiring whether or not anyone is
                signed in.
              </p>
              <Link
                href="/dashboard"
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
              >
                Continue to the dashboard
              </Link>
            </div>
          )}
        </div>
      )}

      {report.kind === "failed" && (
        <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-rose-300">{report.message}</p>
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

      <div className="overflow-hidden rounded-lg border border-zinc-800">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-zinc-800 bg-zinc-900/60 text-xs uppercase tracking-wide text-zinc-500">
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
                  <div className="font-mono text-[11px] text-zinc-600">
                    {d.nasName}
                  </div>
                </td>
                <td className="px-3 py-2 font-mono text-xs text-zinc-400">
                  {d.ipAddress ?? d.nasName}
                </td>
                <td className="px-3 py-2 text-xs text-zinc-400">
                  {d.hasRouterPassword ? (
                    <span className="text-emerald-400">RouterOS</span>
                  ) : (
                    <span className="text-zinc-600">RouterOS missing</span>
                  )}
                  {d.hasRadiusSecret ? (
                    <span className="ml-2 text-emerald-400">secret</span>
                  ) : (
                    <span className="ml-2 text-zinc-600">secret missing</span>
                  )}
                </td>
                <td className="px-3 py-2">
                  <WiringStatus status={d.wiringStatus} />
                  {d.lastVerifiedAt && (
                    <div className="mt-0.5 font-mono text-[11px] text-zinc-600">
                      {new Date(d.lastVerifiedAt).toISOString().slice(0, 16).replace("T", " ")}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2">
                  <div className="flex gap-2">
                    <Button
                      variant="primary"
                      disabled={report.kind === "running"}
                      onClick={() => wire(d.id, "apply")}
                    >
                      {report.kind === "running" && report.deviceId === d.id
                        ? "Working…"
                        : "Apply"}
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={report.kind === "running"}
                      onClick={() => wire(d.id, "verify")}
                    >
                      Verify
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
            {devices.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-8 text-center text-sm text-zinc-500">
                  No routers registered yet. Register one to start.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function WiringStatus({ status }: { status: string }) {
  const map: Record<string, { label: string; className: string }> = {
    wired: { label: "wired", className: "border-emerald-500/20 bg-emerald-500/10 text-emerald-400" },
    broken: { label: "not wired", className: "border-rose-500/20 bg-rose-500/10 text-rose-400" },
    unknown: { label: "not checked", className: "border-zinc-700 bg-zinc-800/60 text-zinc-400" },
  };
  const s = map[status] ?? map.unknown!;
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

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);

    setState({ kind: "saving" });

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
        message: "The platform could not be reached. Check the server and try again.",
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
          placeholder="10.44.0.2"
          hint="The router's IP address or hostname."
        />
        <Input
          label="RouterOS username"
          name="routerUsername"
          placeholder="admin"
          hint="Leave blank to use ROUTEROS_USER."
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
          placeholder="10.44.0.1"
          hint="Leave blank to use the operator's default."
        />
        <Input
          label="CoA port"
          name="coaPort"
          type="number"
          defaultValue={3799}
        />
      </div>

      {state.kind === "error" && (
        <p className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {state.message}
        </p>
      )}

      <div className="mt-4 flex items-center gap-3">
        <Button type="submit" disabled={state.kind === "saving"}>
          {state.kind === "saving" ? "Registering…" : "Register router"}
        </Button>
        <p className="text-[11px] text-zinc-600">
          Registering does not touch the router. Use Apply to push the RADIUS
          settings to it.
        </p>
      </div>
    </form>
  );
}
