"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, Input, Select } from "@/components/ui";
import { RefreshIcon } from "@/components/icons";

/**
 * Finding the routers, and adopting them.
 *
 * Every piece here is a ROW on a ruled sheet, not a box inside a box.
 * A collector, a found device, a scan report — each one is a line under
 * a hairline, so the eye reads down the page instead of jumping between
 * floating cards.
 *
 * THE EXPERIENCE THIS IS BUILT FOR
 *
 * A technician is standing in front of a box they have just been handed.
 * They know what it is called and they know the password. They do not
 * know its IP address, and they should not have to.
 *
 * So the flow is:
 *
 *   1. Press one button. The platform asks the routers it already
 *      manages what is around them, or scans a range through the
 *      collector at that site.
 *   2. The devices come back, each one saying what it is and what the
 *      platform can do with it.
 *   3. Press one button on the device you want. Type the password if the
 *      platform does not have it. That is the whole interaction.
 *
 * THE MANUAL PATH STILL EXISTS
 *
 * Behind a disclosure there is the old form: type the address, type the
 * name, type the secret. It is not the first thing anybody sees.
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

interface ErrorNoteValue {
  title: string;
  message: string;
}

const STATUS_TONES: Record<string, string> = {
  discovered: "bg-emerald-500/15 text-emerald-400",
  adopted: "bg-emerald-500/15 text-emerald-400",
  unsupported: "bg-amber-500/15 text-amber-400",
  unreachable: "bg-zinc-500/15 text-zinc-400",
  ignored: "bg-zinc-500/15 text-zinc-500",
};

const STATUS_LABELS: Record<string, string> = {
  discovered: "Online",
  adopted: "Online",
  unsupported: "Unsupported",
  unreachable: "Offline",
  ignored: "Ignored",
};

/** One error, told in two lines: what failed, and what to do next. */
function ErrorNote({ title, message }: ErrorNoteValue) {
  return (
    <div
      role="alert"
      className="mt-3 flex items-start gap-2.5 border-l-2 border-rose-500 bg-rose-500/[0.07] px-3 py-2"
    >
      <span
        aria-hidden
        className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-400"
      />
      <div className="min-w-0">
        <p className="text-[12px] font-medium text-rose-300">{title}</p>
        <p className="mt-0.5 text-[12px] leading-5 text-rose-200/80">
          {message}
        </p>
      </div>
    </div>
  );
}

export function DeviceDiscovery({
  canManageNetwork = true,
}: {
  canManageNetwork?: boolean;
}) {
  const router = useRouter();

  const [data, setData] = useState<DiscoveryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<ErrorNoteValue | null>(null);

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
        setError({
          title: "Could not load discovery",
          message:
            (payload as { error?: string }).error ??
            "Reload the page to try again.",
        });
        return null;
      }
      setData(payload as DiscoveryPayload);
      setError(null);
      return payload as DiscoveryPayload;
    } catch {
      setError({
        title: "Could not load discovery",
        message:
          "The platform could not be reached. Check your connection, then reload the page.",
      });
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
      if (
        !job ||
        job.status === "pending" ||
        job.status === "running" ||
        job.status === "processing"
      )
        return;
      const diagnostics = job.diagnostics as {
        collectors?: CollectorReport[];
      } | null;
      setReport({
        jobId: job.id,
        status: job.status,
        found: job.found,
        newDevices: job.newDevices,
        collectors: Array.isArray(diagnostics?.collectors)
          ? diagnostics.collectors
          : [],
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
          ...(scope === "subnet"
            ? { range, ...(siteId ? { siteId } : {}) }
            : {}),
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
        setError({
          title: "Discovery did not run",
          message:
            payload.error ??
            payload.detail ??
            "The scan did not start. Check the settings above, then try again.",
        });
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
      setError({
        title: "Discovery did not run",
        message:
          "The platform could not be reached. Check your connection, then try again.",
      });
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
        setAdoptError(
          payload.detail ??
            payload.error ??
            "The router did not answer as expected. Check the username and password, then try again.",
        );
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
      setAdoptError(
        "The platform could not be reached. Check your connection, then try again.",
      );
    } finally {
      setAdopting(false);
    }
  }

  const devices = data?.devices ?? [];
  const pending = devices.filter((d) => d.status === "discovered");
  const routers = data?.routers ?? [];
  const sites = data?.sites ?? [];
  const collectors = data?.collectors ?? [];
  const selectedSiteCollectors = collectors.filter(
    (collector) => collector.siteId === siteId,
  );
  const selectedSiteOnline = selectedSiteCollectors.some(
    (collector) =>
      collector.status === "online" &&
      collector.lastSeenAt !== null &&
      Date.now() - new Date(collector.lastSeenAt).getTime() <= 120_000,
  );

  // When the site service has just been enrolled, keep the collector row
  // current without requiring the operator to reload the page manually.
  useEffect(() => {
    if (loading) return;
    const interval = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(interval);
  }, [loading, load]);

  return (
    <div className="space-y-6">
      <Card
        title="Site collectors"
        description="Finds devices on your local network. Runs inside the Tenvik Windows service and reports over HTTPS."
        action={
          <div className="flex shrink-0 items-center gap-3">
            <span className="text-xs text-zinc-500">
              {collectors.length} connected
            </span>
            <button
              type="button"
              onClick={() => void refreshNow()}
              disabled={refreshing}
              aria-label="Refresh collector status"
              className="group inline-flex items-center gap-1.5 rounded-panel border border-zinc-800 px-2.5 py-1.5 text-[11px] text-zinc-400 transition-colors hover:border-emerald-500/40 hover:text-emerald-300 disabled:opacity-60"
            >
              <RefreshIcon
                className={`h-3.5 w-3.5 transition-colors ${
                  refreshing
                    ? "animate-spin text-emerald-400"
                    : "group-hover:text-emerald-300"
                }`}
              />
              {refreshing ? "Checking…" : "Refresh"}
            </button>
          </div>
        }
      >
        {collectors.length === 0 ? (
          <p className="py-3 text-[13px] text-zinc-500">
            No site collector yet. Set up the Tenvik service on a computer at
            the site to find equipment there.
          </p>
        ) : (
          <ul className="divide-y divide-zinc-800/70">
            {collectors.map((collector) => {
              const online =
                collector.status === "online" &&
                collector.lastSeenAt !== null &&
                Date.now() - new Date(collector.lastSeenAt).getTime() <= 120_000;
              return (
                <li
                  key={collector.id}
                  className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-zinc-200">
                      {collector.name}
                    </p>
                    <p className="mt-0.5 text-[12px] text-zinc-500">
                      {sites.find((site) => site.id === collector.siteId)
                        ?.name ?? "Unknown site"}{" "}
                      · {collector.tokenPrefix}
                      {collector.lastSeenAt
                        ? ` · Last check-in ${new Date(collector.lastSeenAt).toLocaleString()}`
                        : " · Never checked in"}
                    </p>
                    <p
                      className={`mt-1 text-[12px] ${
                        online ? "text-emerald-400" : "text-amber-400"
                      }`}
                    >
                      {collector.status === "revoked"
                        ? "This discovery identity was revoked. Create a new site setup code."
                        : online
                          ? "Connected. This computer can run private subnet scans for this site."
                          : collector.lastSeenAt
                            ? "The collector is not checking in recently. Check that the Windows service is running and can reach Tenvik over outbound HTTPS."
                            : "Waiting for the Windows service to start and check in. Keep the computer online and allow outbound HTTPS."}
                    </p>
                    {collector.lastError && (
                      <p className="mt-1 text-[12px] text-rose-400">
                        {collector.lastError}
                      </p>
                    )}
                  </div>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-medium ${
                      online
                        ? "bg-emerald-500/10 text-emerald-400"
                        : "bg-zinc-800 text-zinc-400"
                    }`}
                  >
                    {online
                      ? "online"
                      : collector.status === "revoked"
                        ? "revoked"
                        : "offline"}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {canManageNetwork && (
          <p className="mt-3 text-[12px] leading-5 text-zinc-500">
            Use the site runtime setup above to connect this computer. The same
            Tenvik service runs management and discovery; no separate collector
            download or Node installation is required.
          </p>
        )}
      </Card>

      {/* Step one — find them. */}
      <Card
        title="Find the equipment on your network"
        description="Discover from a router you already manage, or sweep a private range for MikroTiks. Then pick the device you want to adopt."
      >
        {loading ? (
          <p className="py-3 text-[13px] text-zinc-500">
            Looking at your network…
          </p>
        ) : (
          <div className="space-y-3">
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
                    label={scope === "subnet" ? "Site (optional)" : "Site"}
                    name="siteId"
                    value={siteId}
                    onChange={(event) => setSiteId(event.target.value)}
                    options={[
                      {
                        value: "",
                        label:
                          scope === "subnet" ? "No site yet" : "Choose a site…",
                      },
                      ...sites.map((s) => ({ value: s.id, label: s.name })),
                    ]}
                  />
                </div>
              )}

              {scope === "subnet" && (
                <div className="min-w-[220px] flex-1">
                  <label className="block">
                    <span className="mb-1.5 block text-[13px] text-zinc-500">
                      Your range
                    </span>
                    <input
                      value={range}
                      onChange={(event) => setRange(event.target.value)}
                      placeholder="192.168.88.0/24"
                      className="w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus-ring-console focus:border-emerald-500/60"
                    />
                  </label>
                  <p className="mt-1.5 text-[12px] leading-5 text-zinc-500">
                    Enter a private IPv4 range (maximum /24). A freshly reset
                    MikroTik answers on 192.168.88.0/24.
                  </p>
                  <p
                    className={`mt-2 text-[12px] leading-5 ${
                      selectedSiteOnline ? "text-emerald-400" : "text-zinc-400"
                    }`}
                  >
                    {selectedSiteOnline
                      ? "A collector is online at this site. The scan runs there."
                      : "No collector at this site. The platform sweeps the range directly from the server — that works when the server can reach that network."}
                  </p>
                </div>
              )}
              <Button
                onClick={discover}
                disabled={
                  running ||
                  (scope === "seed" && !seedDeviceId) ||
                  (scope === "site" && !siteId) ||
                  (scope === "subnet" && !range.trim())
                }
              >
                {running ? "Looking…" : "Find the equipment"}
              </Button>
            </div>

            <p className="text-[12px] leading-5 text-zinc-500">
              A range is swept by the collector when one is online at the site;
              otherwise the platform sweeps it directly.
            </p>
          </div>
        )}

        {error && <ErrorNote title={error.title} message={error.message} />}

        {report && (
          <div className="mt-4 border-t border-zinc-800 pt-3">
            <p className="text-[13px] text-zinc-300">
              {report.status === "pending" ||
              report.status === "running" ||
              report.status === "processing"
                ? "Scan queued — waiting for the site collector."
                : `Scan ${report.status}. Found ${report.found} device${
                    report.found === 1 ? "" : "s"
                  }`}
              {report.status !== "pending" &&
              report.status !== "running" &&
              report.status !== "processing" &&
              report.newDevices > 0
                ? ` — ${report.newDevices} new`
                : ""}
              {report.status === "pending" || report.status === "running"
                ? ""
                : "."}
            </p>

            {report.collectors.length > 0 && (
              <ul className="mt-2 divide-y divide-zinc-800/70">
                {report.collectors.map((c, index) => (
                  <li
                    key={`${c.source}-${index}`}
                    className="flex items-baseline gap-2 py-1.5 text-[12px]"
                  >
                    <span
                      className={
                        c.ok ? "text-emerald-400" : "text-amber-500"
                      }
                    >
                      {c.ok ? "✓" : "!"}
                    </span>
                    <span className="w-28 shrink-0 text-zinc-500">
                      {c.source}
                    </span>
                    <span className="min-w-0 text-zinc-400">{c.detail}</span>
                  </li>
                ))}
              </ul>
            )}

            {report.error && (
              <ErrorNote
                title="The scan reported a problem"
                message={report.error}
              />
            )}
          </div>
        )}
      </Card>

      {/* Step two — what was found. */}
      {devices.length > 0 && (
        <Card
          title={
            pending.length > 0
              ? `${pending.length} device${
                  pending.length === 1 ? "" : "s"
                } found`
              : "No new devices found"
          }
          action={
            <button
              type="button"
              onClick={() => void load()}
              className="rounded-panel border border-zinc-800 px-2.5 py-1 text-[11px] text-zinc-400 transition-colors hover:border-emerald-500/40 hover:text-emerald-300"
            >
              Refresh
            </button>
          }
        >
          <ul className="divide-y divide-zinc-800/70">
            {devices.map((device) => {
              const active = chosen?.id === device.id;
              const adoptable = device.status === "discovered";

              return (
                <li
                  key={device.id}
                  className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          STATUS_TONES[device.status]?.includes("emerald")
                            ? "bg-emerald-400"
                            : STATUS_TONES[device.status]?.includes("amber")
                              ? "bg-amber-400"
                              : "bg-zinc-500"
                        }`}
                      />
                      <span className="text-[13px] font-medium text-zinc-100">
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
                        {STATUS_LABELS[device.status] ?? device.status}
                      </span>
                      {device.deviceType !== "unknown" && (
                        <span className="rounded-md bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
                          {device.deviceType.replace("_", " ")}
                        </span>
                      )}
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[12px] text-zinc-400">
                      {device.ipAddress && <span>{device.ipAddress}</span>}
                      {device.macAddress && <span>{device.macAddress}</span>}
                    </div>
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
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {/* Step three — adopt it. */}
      {chosen && (
        <Card
          tone="accent"
          title={`Adopt ${
            chosen.hostname ?? chosen.model ?? "the device"
          } at ${chosen.ipAddress ?? "an unknown address"}`}
          description="The platform logs in, reads what the hardware says about itself, and registers it against the site it was found at."
        >
          <div className="grid gap-3 sm:grid-cols-2">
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
              <span className="mt-0.5 block text-[12px] leading-5 text-zinc-500">
                This changes how every subscriber on this router signs in, so
                it is left alone until you ask for it.
              </span>
            </span>
          </label>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button onClick={adopt} disabled={adopting}>
              {adopting ? "Adopting…" : "Adopt it"}
            </Button>
            {chosen.siteId && (
              <span className="text-[12px] text-zinc-500">
                It will be attached to the site it was found at.
              </span>
            )}
          </div>

          {adoptError && (
            <ErrorNote
              title="The router could not be added"
              message={adoptError}
            />
          )}

          {adopted && (
            <div className="mt-4 border-t border-zinc-800 pt-3">
              <p className="text-[13px] text-emerald-400">
                {adopted.outcome === "updated"
                  ? "The existing router was updated."
                  : "The router is registered."}{" "}
                {adopted.detail}
              </p>
              {adopted.radiusReason && (
                <p className="mt-1 text-[12px] leading-5 text-zinc-500">
                  {adopted.radiusReason}
                </p>
              )}
            </div>
          )}
        </Card>
      )}

      {/* The old way, still here, for the cases the new way cannot reach. */}
      <section>
        <button
          type="button"
          onClick={() => setShowManual((value) => !value)}
          className="flex w-full items-start justify-between gap-4 border-t border-zinc-800 pb-3 pt-4 text-left"
        >
          <span>
            <span className="block text-[13px] font-medium text-zinc-300">
              Manual setup
            </span>
            <span className="mt-0.5 block max-w-2xl text-[12px] leading-5 text-zinc-500">
              Add a router by hand.
            </span>
          </span>
          <span className="shrink-0 text-[12px] text-zinc-500">
            {showManual ? "Hide" : "Show"}
          </span>
        </button>

        {showManual && (
          <div className="border-t border-zinc-800 pb-3 pt-4">
            <ManualRegistration
              sites={sites}
              onChanged={() => void load()}
            />
          </div>
        )}
      </section>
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
  const [error, setError] = useState<ErrorNoteValue | null>(null);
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
        setError({
          title: "The site was not created",
          message:
            payload.message ??
            payload.error ??
            "Check the name and code, then try again.",
        });
        return;
      }

      setMessage("Site created. Now register the router below.");
      form.reset();
      onChanged();
      router.refresh();
    } catch {
      setError({
        title: "The site was not created",
        message:
          "The platform could not be reached. Check your connection, then try again.",
      });
    } finally {
      setCreatingSite(false);
    }
  }

  if (sites.length === 0) {
    return (
      <form onSubmit={createSite} className="space-y-3">
        <p className="text-[12.5px] leading-5 text-zinc-400">
          A router belongs to a site, and this workspace has none yet. Make the
          first one: it is the name of a place you serve — a town, an estate,
          or the office the router sits in.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Site name"
            name="siteName"
            required
            placeholder="Westlands"
          />
          <Input
            label="Short code (optional)"
            name="siteCode"
            placeholder="WSTL"
            hint="Up to 16 letters. Used on reports and equipment labels."
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={creatingSite}>
            {creatingSite ? "Creating…" : "Create the site"}
          </Button>
          {message && (
            <span className="text-xs text-emerald-400">{message}</span>
          )}
        </div>
        {error && <ErrorNote title={error.title} message={error.message} />}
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
        setError({
          title: "The router was not registered",
          message:
            payload.error ?? "Check the address and site, then try again.",
        });
        return;
      }

      setMessage(`Registered ${payload.device?.name ?? "the router"}.`);
      form.reset();
      router.refresh();
    } catch {
      setError({
        title: "The router was not registered",
        message:
          "The platform could not be reached. Check your connection, then try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1.5 block text-[13px] text-zinc-500">Site</span>
          <select
            name="siteId"
            required
            disabled={sites.length === 0}
            defaultValue={sites[0]?.id ?? ""}
            className="w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus-ring-console focus:border-emerald-500/60"
          >
            {sites.map((site) => (
              <option key={site.id} value={site.id}>
                {site.name}
              </option>
            ))}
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
        <Input
          label="API port"
          name="apiPort"
          defaultValue="8728"
          type="number"
        />
      </div>

      <p className="text-xs leading-5 text-zinc-500">
        RouterOS credentials are entered in the Windows setup assistant and stay
        on this computer.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || sites.length === 0}>
          {busy ? "Registering…" : "Register it"}
        </Button>
        {message && <span className="text-xs text-emerald-400">{message}</span>}
      </div>
      {error && <ErrorNote title={error.title} message={error.message} />}
    </form>
  );
}
