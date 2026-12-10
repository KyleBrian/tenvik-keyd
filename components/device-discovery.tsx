"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, Input, Select } from "@/components/ui";
import { RefreshIcon } from "@/components/icons";

/**
 * Finding the routers, and adopting them.
 *
 * THE EXPERIENCE THIS IS BUILT FOR
 *
 * A technician is standing in front of a box they have just been handed.
 * They know what it is called and they know the password. They do not
 * know its IP address, and they should not have to.
 *
 * So the flow is:
 *
 *   1. Press one button. The platform looks at the routers it already
 *      manages and asks each of them what is around it. No address is
 *      typed. No MAC is typed.
 *   2. The devices come back, each one saying what it is and what the
 *      platform can do with it.
 *   3. Press one button on the device you want. Type the password if the
 *      platform does not have it. That is the whole interaction.
 *
 * THE MANUAL PATH STILL EXISTS
 *
 * Underneath, behind a disclosure, there is the old form: type the
 * address, type the name, type the secret. It is not gone, because
 * sometimes the router really is somewhere the platform cannot see. But
 * it is not the first thing anybody sees, and it is not the default.
 */

/** A device as the discovery endpoint returns it. */
interface DiscoveredDevice {
  id: string;
  identityKey: string;
  ipAddress: string | null;
  macAddress: string | null;
  hostname: string | null;
  manufacturer: string | null;
  model: string | null;
  osVersion: string | null;
  serialNumber: string | null;
  deviceType: string;
  vendor: string | null;
  discoverySource: string;
  discoverySources: string[];
  apiPort: number | null;
  apiProtocol: string | null;
  webPort: number | null;
  sshPort: number | null;
  openPorts: number[];
  capabilities: string[];
  status: string;
  statusReason: string | null;
  siteId: string | null;
  adoptedNasDeviceId: string | null;
  hasCredentials: boolean;
}

/** A router the platform already manages — a place to discover from. */
interface SeedRouter {
  id: string;
  name: string;
  nasName: string;
  ipAddress: string | null;
  siteId: string | null;
  model: string | null;
  osVersion: string | null;
  macAddress: string | null;
  healthStatus: string;
}

interface Site {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
}

interface Collector {
  id: string;
  siteId: string;
  name: string;
  tokenPrefix: string;
  status: string;
  version: string | null;
  lastSeenAt: string | null;
  lastError: string | null;
}

interface DiscoveryJob {
  id: string;
  scope: string;
  target: string | null;
  status: string;
  trigger: string;
  found: number;
  newDevices: number;
  updatedDevices: number;
  collectors: string[];
  diagnostics: unknown;
  error: string | null;
  durationMs: number | null;
  createdAt: string;
}

interface CollectorReport {
  source: string;
  ok: boolean;
  detail: string;
  error: string | null;
  observations: number;
  durationMs: number;
}

interface DiscoveryPayload {
  devices: DiscoveredDevice[];
  sites: Site[];
  jobs: DiscoveryJob[];
  collectors: Collector[];
  routers: SeedRouter[];
}

const CAPABILITY_NAMES: Record<string, string> = {
  api: "RouterOS API",
  "api-ssl": "RouterOS API (TLS)",
  web: "Web interface",
  winbox: "WinBox",
  ssh: "SSH",
  snmp: "SNMP",
  none: "no management service",
};

const SOURCE_NAMES: Record<string, string> = {
  mndp: "MNDP",
  lldp: "LLDP",
  cdp: "CDP",
  dhcp: "DHCP",
  arp: "ARP",
  snmp: "SNMP",
  scan: "port sweep",
  manual: "entered by hand",
  collector: "site collector",
};

const STATUS_TONES: Record<string, string> = {
  discovered: "bg-emerald-500/15 text-emerald-400",
  adopted: "bg-emerald-500/15 text-emerald-400",
  unsupported: "bg-amber-500/15 text-amber-400",
  unreachable: "bg-zinc-500/15 text-zinc-400",
  ignored: "bg-zinc-500/15 text-zinc-500",
};

export function DeviceDiscovery({ canManageNetwork = true }: { canManageNetwork?: boolean }) {
  const router = useRouter();

  const [data, setData] = useState<DiscoveryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [scope, setScope] = useState<"seed" | "site" | "subnet">("seed");
  const [seedDeviceId, setSeedDeviceId] = useState("");
  const [siteId, setSiteId] = useState("");
  const [range, setRange] = useState("192.168.88.0/24");
  const [running, setRunning] = useState(false);
  const [pendingJobId, setPendingJobId] = useState<string | null>(null);
  const [report, setReport] = useState<{
    jobId?: string;
    status: string;
    found: number;
    newDevices: number;
    collectors: CollectorReport[];
    error: string | null;
  } | null>(null);

  const [chosen, setChosen] = useState<DiscoveredDevice | null>(null);
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [applyRadius, setApplyRadius] = useState(false);
  const [adopting, setAdopting] = useState(false);
  const [adoptError, setAdoptError] = useState<string | null>(null);
  const [adopted, setAdopted] = useState<{
    outcome: string;
    detail: string;
    radiusApplied: boolean;
    radiusReason: string | null;
  } | null>(null);

  const [showManual, setShowManual] = useState(false);

  const load = useCallback(async (): Promise<DiscoveryPayload | null> => {
    try {
      const response = await fetch("/api/network/discovery", {
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => ({}))) as
        | DiscoveryPayload
        | { error?: string };
      if (!response.ok) {
        setError((payload as { error?: string }).error ?? "Could not load.");
        return null;
      }
      setData(payload as DiscoveryPayload);
      setError(null);
      return payload as DiscoveryPayload;
    } catch {
      setError("The platform could not be reached. Check the server.");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // A refresh the operator asked for: the icon turns while it runs, so the
  // press has an answer even when nothing on the page has changed.
  const refreshNow = useCallback(async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  // The first router the platform manages is the obvious place to start
  // from, and choosing it by default means the common case needs no
  // choosing at all.
  //
  // With no router to start from — the first run — the sweep is the only
  // way in, so that becomes the default.
  useEffect(() => {
    if (!data) return;

    if (data.routers.length === 0) {
      setScope("subnet");
      return;
    }

    if (!seedDeviceId) {
      setSeedDeviceId(data.routers[0]!.id);
    }
  }, [data, seedDeviceId]);

  useEffect(() => {
    if (!data || siteId) return;
    if (data.sites.length === 1) setSiteId(data.sites[0]!.id);
  }, [data, siteId]);

  useEffect(() => {
    if (!pendingJobId) return;
    let active = true;
    const poll = async () => {
      const latest = await load();
      if (!active || !latest) return;
      const job = latest.jobs.find((item) => item.id === pendingJobId);
      if (!job || job.status === "pending" || job.status === "running" || job.status === "processing") return;
      const diagnostics = job.diagnostics as { collectors?: CollectorReport[] } | null;
      setReport({
        jobId: job.id,
        status: job.status,
        found: job.found,
        newDevices: job.newDevices,
        collectors: Array.isArray(diagnostics?.collectors) ? diagnostics.collectors : [],
        error: job.error,
      });
      setPendingJobId(null);
    };
    const interval = window.setInterval(() => void poll(), 3000);
    void poll();
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [pendingJobId, load]);

  async function discover() {
    setRunning(true);
    setError(null);
    setReport(null);
    setPendingJobId(null);
    setChosen(null);
    setAdopted(null);
    setAdoptError(null);

    try {
      const response = await fetch("/api/network/discovery", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scope,
          ...(scope === "seed" ? { seedDeviceId } : {}),
          ...(scope === "site" ? { siteId } : {}),
          ...(scope === "subnet" ? { siteId, range } : {}),
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        found?: number;
        newDevices?: number;
        collectors?: CollectorReport[];
        error?: string;
        detail?: string;
        jobId?: string;
        status?: string;
      };

      if (!response.ok && !payload.collectors) {
        setError(payload.error ?? payload.detail ?? "The discovery did not run.");
        return;
      }

      setReport({
        jobId: payload.jobId,
        status: payload.status ?? "completed",
        found: payload.found ?? 0,
        newDevices: payload.newDevices ?? 0,
        collectors: payload.collectors ?? [],
        error: payload.error ?? null,
      });
      if (payload.jobId && payload.status === "pending") {
        setPendingJobId(payload.jobId);
      }

      await load();
    } catch {
      setError("The platform could not be reached. Check the server.");
    } finally {
      setRunning(false);
    }
  }

  async function adopt() {
    if (!chosen) return;
    setAdopting(true);
    setAdoptError(null);
    setAdopted(null);

    try {
      const response = await fetch("/api/network/discovery/adopt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          deviceId: chosen.id,
          siteId: chosen.siteId ?? (siteId || null),
          username,
          password,
          applyRadius,
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        outcome?: string;
        detail?: string;
        error?: string;
        radiusApplied?: boolean;
        radiusReason?: string | null;
      };

      if (!response.ok || !payload.ok) {
        setAdoptError(payload.detail ?? payload.error ?? "It could not be adopted.");
        return;
      }

      setAdopted({
        outcome: payload.outcome ?? "created",
        detail: payload.detail ?? "Adopted.",
        radiusApplied: payload.radiusApplied ?? false,
        radiusReason: payload.radiusReason ?? null,
      });
      setPassword("");
      await load();
      router.refresh();
    } catch {
      setAdoptError("The platform could not be reached. Check the server.");
    } finally {
      setAdopting(false);
    }
  }

  const devices = data?.devices ?? [];
  const pending = devices.filter((d) => d.status === "discovered");
  const routers = data?.routers ?? [];
  const sites = data?.sites ?? [];
  const collectors = data?.collectors ?? [];
  const selectedSiteCollectors = collectors.filter((collector) => collector.siteId === siteId);
  const selectedSiteOnline = selectedSiteCollectors.some((collector) =>
    collector.status === "online" &&
    collector.lastSeenAt !== null &&
    Date.now() - new Date(collector.lastSeenAt).getTime() <= 120_000
  );

  // When the site service has just been enrolled, keep the collector card
  // current without requiring the operator to reload the page manually.
  useEffect(() => {
    if (loading) return;
    const interval = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(interval);
  }, [loading, load]);

  return (
    <div className="space-y-4">
      <div className="rounded-panel border border-zinc-800 bg-zinc-900 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-medium text-zinc-100">Site collectors</h3>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-500">
              Finds devices on your local network. Runs inside the Tenvik Windows service and reports over HTTPS.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-zinc-500">{collectors.length} connected</span>
            <button
              type="button"
              onClick={() => void refreshNow()}
              disabled={refreshing}
              aria-label="Refresh collector status"
              className="group inline-flex items-center gap-1.5 rounded-panel border border-zinc-800 px-2.5 py-1.5 text-[11px] text-zinc-400 transition-colors hover:border-emerald-500/40 hover:text-emerald-300 disabled:opacity-60"
            >
              <RefreshIcon
                className={`h-3.5 w-3.5 transition-colors ${
                  refreshing ? "animate-spin text-emerald-400" : "group-hover:text-emerald-300"
                }`}
              />
              {refreshing ? "Checking…" : "Refresh"}
            </button>
          </div>
        </div>
        {collectors.length > 0 && (
          <ul className="mt-3 space-y-2">
            {collectors.map((collector) => {
              const online = collector.status === "online" &&
                collector.lastSeenAt !== null &&
                Date.now() - new Date(collector.lastSeenAt).getTime() <= 120_000;
              return (
                <li key={collector.id} className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-zinc-800 px-3 py-2">
                  <div>
                    <p className="text-xs font-medium text-zinc-200">{collector.name}</p>
                    <p className="mt-0.5 text-[11px] text-zinc-500">
                      {sites.find((site) => site.id === collector.siteId)?.name ?? "Unknown site"} · {collector.tokenPrefix}
                      {collector.lastSeenAt ? ` · Last check-in ${new Date(collector.lastSeenAt).toLocaleString()}` : " · Never checked in"}
                    </p>
                    <p className={`mt-1 text-[11px] ${online ? "text-emerald-400" : "text-amber-400"}`}>
                      {collector.status === "revoked"
                        ? "This discovery identity was revoked. Create a new site setup code."
                        : online
                          ? "Connected. This computer can run private subnet scans for this site."
                          : collector.lastSeenAt
                            ? "The collector is not checking in recently. Check that the Windows service is running and can reach Tenvik over outbound HTTPS."
                            : "Waiting for the Windows service to start and check in. Keep the computer online and allow outbound HTTPS."}
                    </p>
                    {collector.lastError && (
                      <p className="mt-1 text-[11px] text-rose-400">{collector.lastError}</p>
                    )}
                  </div>
                  <span className={`rounded-md px-2 py-1 text-[10px] ${online ? "bg-emerald-500/10 text-emerald-400" : "bg-zinc-800 text-zinc-400"}`}>
                    {online ? "online" : collector.status === "revoked" ? "revoked" : "offline"}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {canManageNetwork && (
          <p className="mt-3 text-xs leading-5 text-zinc-500">
            Use the site runtime setup above to connect this computer. The same Tenvik service runs management and discovery; no separate collector download or Node installation is required.
          </p>
        )}
      </div>

      {/* Step one — find them. */}
      <div className="rounded-panel border border-zinc-800 bg-zinc-900 p-4">
        {loading ? (
          <p className="text-xs text-zinc-500">Looking at your network…</p>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
          {routers.length > 0 && (
            <div className="min-w-[200px] flex-1">
              <Select
                label="Start from"
                name="scope"
                value={scope}
                onChange={(event) => {
                  const next = event.target.value;
                  setScope(next as "seed" | "site" | "subnet");
                  if (next === "seed") {
                    const first = routers[0];
                    if (first && !seedDeviceId) setSeedDeviceId(first.id);
                  }
                }}
                options={[
                  { value: "seed", label: "A router I already manage" },
                  ...(sites.length > 0
                    ? [{ value: "site", label: "A whole site" }]
                    : []),
                  { value: "subnet", label: "Sweep a range" },
                ]}
              />
            </div>
          )}

          {scope === "seed" && routers.length > 0 && (
            <div className="min-w-[220px] flex-1">
              <Select
                label="Router"
                name="seedDeviceId"
                value={seedDeviceId}
                onChange={(event) => setSeedDeviceId(event.target.value)}
                options={routers.map((r) => ({
                  value: r.id,
                  label: `${r.name} (${r.ipAddress ?? r.nasName})`,
                }))}
              />
            </div>
          )}

          {(scope === "site" || scope === "subnet") && sites.length > 0 && (
            <div className="min-w-[200px] flex-1">
              <Select
                label="Site"
                name="siteId"
                value={siteId}
                onChange={(event) => setSiteId(event.target.value)}
                options={[
                  { value: "", label: "Choose a site…" },
                  ...sites.map((s) => ({ value: s.id, label: s.name })),
                ]}
              />
            </div>
          )}

          {scope === "subnet" && (
            <div className="min-w-[220px] flex-1">
              <label className="block">
                <span className="mb-1 block text-[13px] text-zinc-500">
                  Your range
                </span>
                <input
                  value={range}
                  onChange={(event) => setRange(event.target.value)}
                  placeholder="192.168.88.0/24"
                  className="w-full rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 focus-ring-console placeholder:text-zinc-500 focus:border-emerald-600/60"
                />
              </label>
              <p className="mt-1 text-[12px] text-zinc-500">
                Enter a private IPv4 range at the selected site (maximum /24). A freshly reset MikroTik answers on 192.168.88.0/24.
                The scan runs on that site&apos;s local collector, never on Tenvik&apos;s cloud server.
              </p>
              <p className={`mt-2 text-[12px] ${selectedSiteOnline ? "text-emerald-400" : "text-amber-400"}`}>
                {selectedSiteOnline
                  ? "A collector is online at this site."
                  : sites.length === 0
                    ? "There is no site yet, so there is nowhere to run the scan. Create a site under “Register a router by hand” below, then come back."
                    : "No collector is currently online at this site. Enrol and start one below before scanning."}
              </p>
            </div>
          )}
          <Button
            onClick={discover}
            disabled={running || (scope === "seed" && !seedDeviceId) || ((scope === "site" || scope === "subnet") && !siteId) || (scope === "subnet" && (!range.trim() || !selectedSiteOnline))}
          >
            {running ? "Looking…" : "Find the equipment"}
          </Button>
          </div>
        )}

        <p className="mt-3 text-[12px] text-zinc-500">
          A private range is scanned by the collector at that site, never from the cloud.
        </p>

        {error && (
          <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
            {error}
          </p>
        )}

        {report && (
          <div className="mt-3 rounded-panel border border-zinc-800 bg-zinc-900 p-3">
            <p className="text-xs text-zinc-300">
              {report.status === "pending" || report.status === "running" || report.status === "processing"
                ? "Scan queued — waiting for the site collector"
                : `Scan ${report.status}. Found ${report.found} device${report.found === 1 ? "" : "s"}`}
              {report.status !== "pending" && report.status !== "running" && report.status !== "processing" && report.newDevices > 0
                ? ` — ${report.newDevices} new`
                : ""}
              {report.status === "pending" || report.status === "running" ? "…" : "."}
            </p>

            {report.collectors.length > 0 && (
              <ul className="mt-2 space-y-1">
                {report.collectors.map((c, index) => (
                  <li key={`${c.source}-${index}`} className="flex gap-2 text-[11px]">
                    <span className={c.ok ? "text-emerald-400" : "text-amber-500"}>
                      {c.ok ? "✓" : "!"}
                    </span>
                    <span className="text-zinc-500">{c.source}</span>
                    <span className="text-zinc-400">{c.detail}</span>
                  </li>
                ))}
              </ul>
            )}

            {report.error && (
              <p className="mt-2 text-[11px] text-rose-400">{report.error}</p>
            )}
          </div>
        )}
      </div>

      {/* Step two — what was found. */}
      {devices.length > 0 && (
        <div className="rounded-panel border border-zinc-800 bg-zinc-900 p-4">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-zinc-300">
              {pending.length > 0
                ? `${pending.length} device${pending.length === 1 ? "" : "s"} waiting to be adopted`
                : "Nothing is waiting to be adopted"}
            </p>
            <button
              type="button"
              onClick={() => void load()}
              className="text-[12px] text-zinc-500 underline-offset-2 hover:text-zinc-300 hover:underline"
            >
              Refresh
            </button>
          </div>

          <ul className="mt-3 space-y-2">
            {devices.map((device) => {
              const active = chosen?.id === device.id;
              const adoptable = device.status === "discovered";

              return (
                <li
                  key={device.id}
                  className={`rounded-panel border p-3 transition-colors ${
                    active
                      ? "border-emerald-600/50 bg-emerald-500/10"
                      : "border-zinc-800 bg-zinc-900"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-zinc-100">
                          {device.hostname ??
                            device.model ??
                            device.manufacturer ??
                            "Unnamed device"}
                        </span>
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                            STATUS_TONES[device.status] ??
                            "bg-zinc-500/15 text-zinc-400"
                          }`}
                        >
                          {device.status}
                        </span>
                        {device.deviceType !== "unknown" && (
                          <span className="rounded-md bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
                            {device.deviceType.replace("_", " ")}
                          </span>
                        )}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[12px] text-zinc-500">
                        {device.ipAddress && <span>{device.ipAddress}</span>}
                        {device.macAddress && <span>{device.macAddress}</span>}
                        {device.model && <span>{device.model}</span>}
                        {device.osVersion && <span>v{device.osVersion}</span>}
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-zinc-500">
                        {device.discoverySources.map((source) => (
                          <span key={source} className="rounded bg-zinc-800/80 px-1.5 py-0.5">
                            {SOURCE_NAMES[source] ?? source}
                          </span>
                        ))}
                        {device.capabilities
                          .filter((c) => c !== "none")
                          .map((capability) => (
                            <span key={capability} className="text-emerald-400/80">
                              {CAPABILITY_NAMES[capability] ?? capability}
                            </span>
                          ))}
                        {device.capabilities.includes("none") && (
                          <span className="text-amber-500/80">
                            no management service
                          </span>
                        )}
                      </div>

                      {device.statusReason && (
                        <p className="mt-1.5 text-[12px] text-zinc-500">
                          {device.statusReason}
                        </p>
                      )}
                    </div>

                    {adoptable && (
                      <Button
                        variant={active ? "secondary" : "primary"}
                        onClick={() => {
                          setChosen(active ? null : device);
                          setAdopted(null);
                          setAdoptError(null);
                        }}
                      >
                        {active ? "Chosen" : "Adopt this one"}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Step three — adopt it. */}
      {chosen && (
        <div className="rounded-panel border border-emerald-600/40 bg-emerald-500/5 p-4">
          <p className="text-sm font-medium text-zinc-100">
            Adopt {chosen.hostname ?? chosen.model ?? "the device"} at{" "}
            {chosen.ipAddress ?? "an unknown address"}
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            The platform logs in, reads what the hardware says about itself,
            and registers it against the site it was found at.
          </p>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Input
              label="RouterOS username"
              name="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
            <Input
              label="RouterOS password"
              name="password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              hint={
                chosen.hasCredentials
                  ? "A password was already offered for this device. Type one to replace it."
                  : "Leave blank for a freshly reset router (default password is empty). Stored encrypted. Never shown again."
              }
            />
          </div>

          <label className="mt-3 flex items-start gap-2 text-xs text-zinc-400">
            <input
              type="checkbox"
              checked={applyRadius}
              onChange={(event) => setApplyRadius(event.target.checked)}
              className="mt-0.5"
            />
            <span>
              Also point this router at my RADIUS server now.
              <span className="mt-0.5 block text-[12px] text-zinc-500">
                This changes how every subscriber on this router signs in,
                so it is left alone until you ask for it.
              </span>
            </span>
          </label>

          <div className="mt-3 flex items-center gap-3">
            <Button
              onClick={adopt}
              disabled={adopting}
            >
              {adopting ? "Adopting…" : "Adopt it"}
            </Button>
            {chosen.siteId && (
              <span className="text-[12px] text-zinc-500">
                It will be attached to the site it was found at.
              </span>
            )}
          </div>

          {adoptError && (
            <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
              {adoptError}
            </p>
          )}

          {adopted && (
            <div className="mt-3 rounded-panel border border-zinc-800 bg-zinc-900 p-3">
              <p className="text-xs text-emerald-400">
                {adopted.outcome === "updated"
                  ? "The existing router was updated."
                  : "The router is registered."}{" "}
                {adopted.detail}
              </p>
              {adopted.radiusReason && (
                <p className="mt-1.5 text-[12px] text-zinc-500">
                  {adopted.radiusReason}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* The old way, still here, for the cases the new way cannot reach. */}
      <div className="rounded-panel border border-zinc-800 bg-zinc-900">
        <button
          type="button"
          onClick={() => setShowManual((value) => !value)}
          className="flex w-full items-center justify-between px-4 py-3 text-left"
        >
          <span>
            <span className="block text-xs font-medium text-zinc-300">
              Register a router by hand
            </span>
            <span className="mt-0.5 block text-[12px] text-zinc-500">
              For a router the platform cannot find — behind a firewall it
              does not control, or on a network it cannot reach. Everything
              else should use the discovery above.
            </span>
          </span>
          <span className="text-xs text-zinc-500">{showManual ? "Hide" : "Show"}</span>
        </button>

        {showManual && (
          <div className="border-t border-zinc-800 px-4 py-3">
            <ManualRegistration sites={sites} onChanged={() => void load()} />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The manual metadata form. It records the site and router address only;
 * the Windows assistant handles RouterOS credentials locally.
 *
 * A router has to belong to a site, and a brand-new organisation has no
 * site yet — which used to leave this form disabled with nothing to press.
 * So when there is no site, the form makes one first.
 */
function ManualRegistration({
  sites,
  onChanged,
}: {
  sites: Site[];
  onChanged: () => void;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creatingSite, setCreatingSite] = useState(false);

  async function createSite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreatingSite(true);
    setMessage(null);
    setError(null);

    const form = event.currentTarget;
    const body = new FormData(form);
    const name = String(body.get("siteName") ?? "").trim();

    try {
      const response = await fetch("/api/sites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          // The code is the short handle finance and the field team use.
          // Uppercased, and taken from the name when it is not typed.
          code: String(body.get("siteCode") ?? name)
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 16),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };

      if (!response.ok) {
        setError(
          payload.message ?? payload.error ?? "The site could not be created.",
        );
        return;
      }

      setMessage("Site created. Now register the router below.");
      form.reset();
      onChanged();
      router.refresh();
    } catch {
      setError("The platform could not be reached. Check the server.");
    } finally {
      setCreatingSite(false);
    }
  }

  if (sites.length === 0) {
    return (
      <form onSubmit={createSite} className="space-y-3">
        <p className="text-[12.5px] leading-5 text-zinc-400">
          A router belongs to a site, and this organisation has none yet. Make
          the first one: it is the name of a place you serve — a town, an
          estate, or the office the router sits in.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Site name" name="siteName" required placeholder="Westlands" />
          <Input
            label="Short code (optional)"
            name="siteCode"
            placeholder="WSTL"
            hint="Up to 16 letters. Used on reports and equipment labels."
          />
        </div>
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={creatingSite}>
            {creatingSite ? "Creating…" : "Create the site"}
          </Button>
          {message && <span className="text-xs text-emerald-400">{message}</span>}
          {error && <span className="text-xs text-rose-500">{error}</span>}
        </div>
      </form>
    );
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);

    const form = event.currentTarget;
    const body = new FormData(form);

    try {
      const response = await fetch("/api/network/devices", {
        method: "POST",
        body,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        device?: { name: string };
      };

      if (!response.ok) {
        setError(payload.error ?? "The router could not be registered.");
        return;
      }

      setMessage(`Registered ${payload.device?.name ?? "the router"}.`);
      form.reset();
      router.refresh();
    } catch {
      setError("The platform could not be reached. Check the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-[13px] text-zinc-500">Site</span>
          <select name="siteId" required disabled={sites.length === 0} defaultValue={sites[0]?.id ?? ""} className="w-full rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 focus-ring-console">
            {sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
          </select>
        </label>
        <Input label="Name" name="name" required placeholder="Westlands Core" />
        <Input
          label="Address"
          name="nasName"
          required
          placeholder="10.0.0.1"
          hint="The router's own IP address."
        />
        <Input
          label="CoA port"
          name="coaPort"
          defaultValue="3799"
          type="number"
        />
      </div>

      <p className="text-xs leading-5 text-zinc-500">RouterOS credentials are entered in the Windows setup assistant and stay on this computer.</p>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy || sites.length === 0}>
          {busy ? "Registering…" : "Register it"}
        </Button>
        {message && <span className="text-xs text-emerald-400">{message}</span>}
        {error && <span className="text-xs text-rose-500">{error}</span>}
      </div>
    </form>
  );
}

/** The card the discovery panel lives in. */
export function DeviceDiscoveryCard({ canManageNetwork = true }: { canManageNetwork?: boolean }) {
  return (
    <Card
      title="Find the equipment on your network"
      description="Discover from managed routers or scan a private site network through its local collector, then choose what to adopt"
      tone="accent"
    >
      <DeviceDiscovery canManageNetwork={canManageNetwork} />
    </Card>
  );
}
