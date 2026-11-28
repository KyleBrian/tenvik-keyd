"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, Input } from "@/components/ui";

/**
 * Find the routers, then connect one.
 *
 * The two steps that decide whether an ISP buys a billing platform are the
 * ones that used to take the longest: finding the router, and making the
 * platform talk to it. Both are here, in one card, in the order they
 * happen.
 *
 * The first one is a sweep of the operator's own private range. It needs no
 * credential, it changes nothing, and it reports the model and the version
 * of anything that answers — so the operator can tell the CCR2004 from the
 * hEX before typing a password into it.
 *
 * The second one is one press: log in, save the router, write the four
 * RADIUS settings into it, and read them back. The timings come back with
 * the report, because "how fast does it integrate" should be a number.
 */

interface DiscoveredRouter {
  host: string;
  port: number;
  model: string | null;
  version: string | null;
  identity: string | null;
  fingerprint: "routeros-api" | "mikrotik-web" | "unknown";
  openPorts: number[];
}

interface ScanResult {
  range: string;
  hostsChecked: number;
  openHosts: number;
  routers: DiscoveredRouter[];
  durationMs: number;
}

interface ConnectResult {
  ok: boolean;
  device: { id: string; name: string; host: string };
  identity: { model: string | null; version: string | null };
  changes: Array<{ step: string; action: string; detail?: string }>;
  checks: Array<{ step: string; ok: boolean; detail: string }>;
  error: string | null;
  timings: Record<string, number>;
}

const PORT_NAMES: Record<number, string> = {
  8728: "API",
  8729: "API-SSL",
  80: "web",
  443: "web-ssl",
  8291: "WinBox",
};

export function RouterDiscovery() {
  const router = useRouter();
  const [range, setRange] = useState("192.168.1.0/24");
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const [chosen, setChosen] = useState<DiscoveredRouter | null>(null);
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("admin");
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [result, setResult] = useState<ConnectResult | null>(null);

  async function findRouters() {
    setScanning(true);
    setScanError(null);
    setResult(null);
    setChosen(null);
    try {
      const response = await fetch("/api/network/discover", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ range }),
      });
      const payload = (await response.json().catch(() => ({}))) as
        | (ScanResult & { error?: string })
        | { error?: string };
      if (!response.ok) {
        setScanError(
          (payload as { error?: string }).error ?? "The sweep could not run.",
        );
        return;
      }
      setScan(payload as ScanResult);
    } catch {
      setScanError("The platform could not be reached. Check the server.");
    } finally {
      setScanning(false);
    }
  }

  async function connect() {
    if (!chosen) return;
    setConnecting(true);
    setConnectError(null);
    setResult(null);
    try {
      const response = await fetch("/api/network/connect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          host: chosen.host,
          port: chosen.port,
          routerUsername: username,
          routerPassword: password,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as ConnectResult & {
        error?: string;
      };
      if (!response.ok) {
        setConnectError(
          payload.error ?? "The router could not be connected.",
        );
        return;
      }
      setResult(payload);
      setPassword("");
      router.refresh();
    } catch {
      setConnectError("The platform could not be reached. Check the server.");
    } finally {
      setConnecting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Step one — find them. */}
      <div className="rounded-panel border border-zinc-800 bg-zinc-900 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1">
            <label className="block">
              <span className="mb-1 block text-[13px] text-zinc-500">
                Your network
              </span>
              <input
                value={range}
                onChange={(event) => setRange(event.target.value)}
                placeholder="192.168.1.0/24"
                className="w-full rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 focus-ring-console placeholder:text-zinc-500 focus:border-emerald-600/60"
              />
            </label>
            <p className="mt-1 text-[12px] text-zinc-500">
              A private range on your own network. Nothing outside it is
              scanned, and nothing is changed.
            </p>
          </div>
          <Button onClick={findRouters} disabled={scanning}>
            {scanning ? "Looking…" : "Find my routers"}
          </Button>
        </div>

        {scanError && (
          <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
            {scanError}
          </p>
        )}

        {scan && (
          <div className="mt-4">
            <p className="text-xs text-zinc-500">
              {scan.routers.length === 0 ? (
                <>
                  Nothing on {scan.range} answered as a MikroTik. Checked{" "}
                  {scan.hostsChecked} addresses in {scan.durationMs}ms.
                </>
              ) : (
                <>
                  {scan.routers.length} MikroTik
                  {scan.routers.length === 1 ? "" : "s"} on {scan.range} —{" "}
                  {scan.hostsChecked} addresses checked in {scan.durationMs}ms.
                </>
              )}
            </p>

            {scan.routers.length > 0 && (
              <ul className="mt-3 space-y-2">
                {scan.routers.map((router) => {
                  const active = chosen?.host === router.host;
                  return (
                    <li
                      key={router.host}
                      className={`rounded-panel border p-3 transition-colors ${
                        active
                          ? "border-emerald-600/50 bg-emerald-500/10"
                          : "border-zinc-800 bg-zinc-900"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="text-sm font-medium text-zinc-100">
                            {router.model ?? "MikroTik"}
                            <span className="ml-2 font-mono text-xs text-zinc-400">
                              {router.host}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-zinc-500">
                            {router.version && <span>{router.version}</span>}
                            <span>API on :{router.port}</span>
                            {router.openPorts
                              .filter((p) => p !== router.port)
                              .map((p) => (
                                <span key={p}>
                                  {PORT_NAMES[p] ?? `port ${p}`}
                                </span>
                              ))}
                          </div>
                        </div>
                        <Button
                          variant={active ? "secondary" : "primary"}
                          onClick={() => {
                            setChosen(active ? null : router);
                            setResult(null);
                            setConnectError(null);
                          }}
                        >
                          {active ? "Chosen" : "Connect this one"}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Step two — connect it. */}
      {chosen && (
        <div className="rounded-panel border border-emerald-600/40 bg-emerald-500/5 p-4">
          <p className="text-sm font-medium text-zinc-100">
            Connect {chosen.model ?? "the router"} at {chosen.host}
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            One press: log in, save it, point it at your RADIUS server, and
            read the wiring back.
          </p>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Input
              label="RouterOS username"
              name="routerUsername"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
            <Input
              label="RouterOS password"
              name="routerPassword"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              hint="Stored encrypted. Never shown again."
            />
          </div>

          <div className="mt-3 flex items-center gap-3">
            <Button onClick={connect} disabled={connecting || !password}>
              {connecting ? "Connecting…" : "Connect and wire it"}
            </Button>
            {result?.timings?.total !== undefined && (
              <span className="font-mono text-xs text-zinc-500">
                {(result.timings.total ?? 0).toLocaleString()}ms
              </span>
            )}
          </div>

          {connectError && (
            <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
              {connectError}
            </p>
          )}

          {result && (
            <div className="mt-4 rounded-panel border border-zinc-800 bg-zinc-900 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-md px-2 py-0.5 text-xs font-medium ${
                    result.ok
                      ? "bg-emerald-500/15 text-emerald-400"
                      : "bg-rose-500/15 text-rose-400"
                  }`}
                >
                  {result.ok ? "Connected and wired" : "Not finished"}
                </span>
                {result.identity?.model && (
                  <span className="text-xs text-zinc-400">
                    {result.identity.model}
                    {result.identity.version ? ` · ${result.identity.version}` : ""}
                  </span>
                )}
              </div>

              {result.error && (
                <p className="mt-2 text-xs text-rose-400">{result.error}</p>
              )}

              <ul className="mt-3 space-y-1.5">
                {result.checks.map((check) => (
                  <li key={check.step} className="flex gap-2 text-xs">
                    <span
                      className={check.ok ? "text-emerald-400" : "text-rose-500"}
                    >
                      {check.ok ? "✓" : "✕"}
                    </span>
                    <span className="text-zinc-300">{check.step}</span>
                    <span className="text-zinc-500">{check.detail}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-zinc-800 pt-3 font-mono text-[12px] text-zinc-500">
                {Object.entries(result.timings).map(([key, value]) => (
                  <span key={key}>
                    {key} {value}ms
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The card the discovery panel lives in. */
export function RouterDiscoveryCard() {
  return (
    <Card
      title="Find a router on your network"
      description="Sweep your own private range, pick the MikroTik, and wire it to RADIUS in one press"
    >
      <RouterDiscovery />
    </Card>
  );
}
