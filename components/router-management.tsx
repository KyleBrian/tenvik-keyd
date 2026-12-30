"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DataTable,
  EmptyState,
  FormError,
  Panel,
  StatusPill,
  type DataTableColumn,
} from "@/components/platform/ui";
import {
  platformFocusRing,
  shellTokens,
  type StatusTone,
} from "@/lib/platform/tokens";

type Site = { id: string; name: string };

type RouterRow = {
  id: string;
  name: string;
  nasName: string | null;
  ipAddress: string | null;
  routerUsername: string | null;
  apiPort: number;
  healthStatus: string | null;
  healthCheckedAt: string | null;
  osVersion: string | null;
  vendor: string | null;
  siteId: string | null;
  siteName: string | null;
  hasRouterPassword: boolean;
  isActive: boolean;
};

type RouterDraft = {
  id?: string;
  name: string;
  nasName: string;
  siteId: string;
  routerUsername: string;
  routerPassword: string;
  apiPort: string;
};

type DiscoveredRow = {
  id: string;
  ipAddress: string | null;
  macAddress: string | null;
  hostname: string | null;
  model: string | null;
  osVersion: string | null;
  apiPort: number | null;
  apiProtocol: string | null;
  openPorts: number[];
  status: string;
  adoptedNasDeviceId: string | null;
};

type DiscoveryResponse = {
  devices?: DiscoveredRow[];
  found?: number;
  status?: string;
  collectors?: Array<{ source?: string; ok?: boolean; detail?: string; error?: string | null }>;
  error?: string;
};

type CollectorRow = {
  id: string;
  siteId: string;
  name: string;
  tokenPrefix: string;
  status: string;
  version: string | null;
  lastSeenAt: string | null;
  lastError: string | null;
};

type CollectorsResponse = {
  collectors?: CollectorRow[];
  error?: string;
};

const EMPTY_DRAFT: RouterDraft = {
  name: "",
  nasName: "",
  siteId: "",
  routerUsername: "admin",
  routerPassword: "",
  apiPort: "8728",
};

const FIELD =
  "w-full rounded-xl border border-platform-line bg-platform-panel px-3 py-2 text-[13px] text-platform-ink placeholder:text-platform-faint outline-none transition focus:border-platform-accent focus:ring-2 focus:ring-platform-accent/15";

function routerState(row: RouterRow): { tone: StatusTone; label: string } {
  if (!row.isActive) return { tone: "neutral", label: "Switched off" };
  switch (row.healthStatus) {
    case "online":
      return { tone: "ok", label: "Working" };
    case "offline":
      return { tone: "danger", label: "Offline" };
    case "degraded":
      return { tone: "warn", label: "Needs a check" };
    default:
      return { tone: "neutral", label: "Not checked" };
  }
}

function checkedAt(value: string | null): string {
  if (!value) return "Never checked";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Never checked";
  return `Checked ${date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  })} UTC`;
}

function collectorSeenAt(value: string | null): string {
  if (!value) return "Never checked in";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Never checked in";
  return `Last seen ${date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  })} UTC`;
}

function SummaryCard({
  label,
  value,
  hint,
  tone = "ink",
}: {
  label: string;
  value: string | number;
  hint: string;
  tone?: "ink" | "ok" | "danger" | "muted";
}) {
  const valueTone =
    tone === "ok"
      ? "text-platform-ok"
      : tone === "danger"
        ? "text-platform-danger"
        : tone === "muted"
          ? "text-platform-faint"
          : "text-platform-ink";
  return (
    <div className="rounded-2xl border border-platform-line bg-platform-panel px-4 py-3.5 shadow-console">
      <div className="text-[12.5px] font-medium text-platform-muted">{label}</div>
      <div className={`metric-number mt-2 text-[26px] font-semibold leading-none tracking-[-0.02em] tabular-nums ${valueTone}`}>
        {value}
      </div>
      <div className="mt-2 text-[12px] text-platform-faint">{hint}</div>
    </div>
  );
}

export function RouterManagement({
  sites,
  canManage,
  initialSiteFilter = null,
}: {
  sites: Site[];
  canManage: boolean;
  initialSiteFilter?: string | null;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<RouterRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [siteFilter, setSiteFilter] = useState<string>(initialSiteFilter ?? "all");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState<RouterDraft | null>(null);
  const [discoveryRange, setDiscoveryRange] = useState("192.168.88.0/24");
  const [discoveryBusy, setDiscoveryBusy] = useState(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [discoveryResult, setDiscoveryResult] = useState<DiscoveryResponse | null>(null);
  const [discoverySiteId, setDiscoverySiteId] = useState(initialSiteFilter ?? sites[0]?.id ?? "");
  const [collectors, setCollectors] = useState<CollectorRow[]>([]);
  const [collectorName, setCollectorName] = useState("Site LAN agent");
  const [collectorSiteId, setCollectorSiteId] = useState(sites[0]?.id ?? "");
  const [collectorToken, setCollectorToken] = useState<string | null>(null);
  const [collectorBusy, setCollectorBusy] = useState(false);
  const [collectorError, setCollectorError] = useState<string | null>(null);
  const [discoveredDevices, setDiscoveredDevices] = useState<DiscoveredRow[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/network/devices", { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as {
        devices?: RouterRow[];
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error ?? "Could not load routers.");
      setRows(payload.devices ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load routers.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCollectors = useCallback(async () => {
    try {
      const response = await fetch("/api/network/collectors", { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as CollectorsResponse;
      if (response.ok) setCollectors(payload.collectors ?? []);
    } catch {
      // The router list must still load when collector status is unavailable.
    }
  }, []);

  const loadDiscovery = useCallback(async () => {
    try {
      const response = await fetch("/api/network/discovery", { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as { devices?: DiscoveredRow[] };
      if (response.ok) {
        setDiscoveredDevices((payload.devices ?? []).filter((device) => device.status !== "ignored"));
      }
    } catch {
      // The router list must still load when discovery history is unavailable.
    }
  }, []);

  useEffect(() => {
    void load();
    void loadCollectors();
    void loadDiscovery();
  }, [load, loadCollectors, loadDiscovery]);

  useEffect(() => {
    if (discoveryResult?.status !== "pending") return;
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      void loadDiscovery();
      if (attempts >= 15) window.clearInterval(timer);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [discoveryResult?.status, loadDiscovery]);

  const summary = useMemo(() => {
    const active = rows.filter((row) => row.isActive);
    return {
      total: rows.length,
      working: active.filter((row) => row.healthStatus === "online").length,
      offline: active.filter((row) => row.healthStatus === "offline").length,
      unchecked: active.filter(
        (row) => row.healthStatus !== "online" && row.healthStatus !== "offline" && row.healthStatus !== "degraded",
      ).length,
    };
  }, [rows]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (siteFilter === "none" && row.siteId !== null) return false;
      if (siteFilter !== "all" && siteFilter !== "none" && row.siteId !== siteFilter) {
        return false;
      }
      if (!needle) return true;
      return [row.name, row.nasName, row.ipAddress, row.siteName, row.osVersion]
        .some((value) => value?.toLowerCase().includes(needle));
    });
  }, [rows, query, siteFilter]);

  function discoveredRegistered(device: DiscoveredRow) {
    if (device.adoptedNasDeviceId) return true;
    if (!device.ipAddress) return false;
    return rows.some(
      (row) => row.nasName === device.ipAddress || row.ipAddress === device.ipAddress,
    );
  }

  function openCreate() {
    setError(null);
    setNotice(null);
    setDraft({
      ...EMPTY_DRAFT,
      siteId:
        siteFilter !== "all" && siteFilter !== "none"
          ? siteFilter
          : (sites[0]?.id ?? ""),
    });
  }

  async function runScan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDiscoveryBusy(true);
    setDiscoveryError(null);
    setNotice(null);
    setDiscoveryResult(null);
    try {
      const response = await fetch("/api/network/discovery", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scope: "subnet",
          range: discoveryRange,
          ...(discoverySiteId ? { siteId: discoverySiteId } : {}),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as DiscoveryResponse;
      if (!response.ok) throw new Error(payload.error ?? "The LAN scan could not run.");
      setDiscoveryResult(payload);
      if (!payload.devices?.length) {
        const detail = payload.collectors?.map((item) => item.detail).filter(Boolean).join(" ");
        if (detail) setNotice(detail);
      }
    } catch (cause) {
      setDiscoveryError(cause instanceof Error ? cause.message : "The LAN scan could not run.");
    } finally {
      setDiscoveryBusy(false);
    }
  }

  async function enrollCollector(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const siteId = collectorSiteId || sites[0]?.id || "";
    if (!siteId) {
      setCollectorError("Create a site before enrolling a collector.");
      return;
    }
    setCollectorBusy(true);
    setCollectorError(null);
    setCollectorToken(null);
    setNotice(null);
    try {
      const response = await fetch("/api/network/collectors", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ siteId, name: collectorName.trim() || "Site LAN agent" }),
      });
      const payload = (await response.json().catch(() => ({}))) as { token?: string; error?: string };
      if (!response.ok || !payload.token) {
        throw new Error(payload.error ?? "Could not enroll the collector.");
      }
      setCollectorToken(payload.token);
      setCollectorName("Site LAN agent");
      await loadCollectors();
    } catch (cause) {
      setCollectorError(cause instanceof Error ? cause.message : "Could not enroll the collector.");
    } finally {
      setCollectorBusy(false);
    }
  }

  function pickDiscovered(row: DiscoveredRow) {
    setError(null);
    setNotice(null);
    setDraft({
      ...EMPTY_DRAFT,
      name: row.hostname || row.model || `MikroTik ${row.ipAddress ?? ""}`.trim(),
      nasName: row.ipAddress ?? "",
      siteId:
        siteFilter !== "all" && siteFilter !== "none"
          ? siteFilter
          : (sites[0]?.id ?? ""),
      routerUsername: "admin",
      apiPort: String(row.apiPort ?? 8728),
    });
  }

  function openEdit(row: RouterRow) {
    setError(null);
    setNotice(null);
    setDraft({
      id: row.id,
      name: row.name,
      nasName: row.nasName ?? row.ipAddress ?? "",
      siteId: row.siteId ?? sites[0]?.id ?? "",
      routerUsername: row.routerUsername ?? "admin",
      routerPassword: "",
      apiPort: String(row.apiPort),
    });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    if (!draft.siteId) {
      setError("Choose the site this router belongs to. Create a site first if the list is empty.");
      return;
    }

    setBusy(draft.id ?? "new");
    setError(null);
    setNotice(null);
    try {
      const data = new FormData();
      for (const [key, value] of Object.entries(draft)) {
        if (key !== "id") data.set(key, value);
      }

      let response: Response;
      if (!draft.id) {
        response = await fetch("/api/network/devices", { method: "POST", body: data });
      } else {
        data.set("id", draft.id);
        response = await fetch("/api/network/devices", { method: "PUT", body: data });
      }
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not save the router.");

      if (draft.id) {
        const siteData = new FormData();
        siteData.set("siteId", draft.siteId);
        siteData.set("returnTo", "/dashboard/network");
        const siteResponse = await fetch(`/api/network/routers/${draft.id}/site`, {
          method: "POST",
          body: siteData,
        });
        if (!siteResponse.ok) {
          throw new Error("Router details were saved, but its site could not be updated.");
        }
      }

      setDraft(null);
      setNotice(draft.id ? "Router updated." : "Router added.");
      await Promise.all([load(), loadDiscovery()]);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the router.");
    } finally {
      setBusy(null);
    }
  }

  async function check(row: RouterRow) {
    setBusy(row.id);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/network/routers/${row.id}/check`, { method: "POST" });
      const payload = (await response.json().catch(() => ({}))) as {
        summary?: string;
        error?: string;
        detail?: string;
        pending?: boolean;
        jobId?: string;
      };
      if (!response.ok) throw new Error(payload.error ?? "The router check could not run.");
      if (response.status === 202 && payload.pending && payload.jobId) {
        setNotice(
          [payload.summary, payload.detail].filter(Boolean).join(" ") ||
            "Check sent to the LAN agent. Waiting for it to report…",
        );
        for (let attempt = 0; attempt < 25; attempt += 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 2000));
          const statusResponse = await fetch(
            `/api/network/routers/${row.id}/check?jobId=${encodeURIComponent(payload.jobId)}`,
            { cache: "no-store" },
          );
          const statusPayload = (await statusResponse.json().catch(() => ({}))) as {
            pending?: boolean;
            summary?: string;
            detail?: string;
            error?: string;
          };
          if (!statusResponse.ok) {
            throw new Error(statusPayload.error ?? "Could not read the router check result.");
          }
          if (!statusPayload.pending) {
            setNotice(
              [statusPayload.summary, statusPayload.detail].filter(Boolean).join(" ") ||
                "Router check finished.",
            );
            await load();
            return;
          }
        }
        setNotice("The LAN agent did not report in time. Press Check again.");
        await load();
        return;
      }
      setNotice([payload.summary, payload.detail].filter(Boolean).join(" ") || "Router check finished.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The router check could not run.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(row: RouterRow) {
    if (
      !window.confirm(
        `Delete router "${row.name}"? This removes its router record from this workspace.`,
      )
    ) {
      return;
    }
    setBusy(row.id);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/network/devices/${row.id}`, { method: "DELETE" });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not delete the router.");
      setNotice("Router deleted.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete the router.");
    } finally {
      setBusy(null);
    }
  }

  const columns: Array<DataTableColumn<RouterRow>> = [
    {
      key: "router",
      header: "Router",
      render: (row) => (
        <div className="min-w-0">
          <div className="truncate text-[13.5px] font-semibold text-platform-ink">{row.name}</div>
          <div className="mt-0.5 truncate text-[12px] text-platform-faint">
            {row.vendor ?? "MikroTik"}
            {row.osVersion ? ` · RouterOS ${row.osVersion}` : ""}
          </div>
        </div>
      ),
    },
    {
      key: "site",
      header: "Site",
      render: (row) =>
        row.siteName ? (
          <Link
            href={`/dashboard/network?site=${row.siteId}`}
            className="text-[13px] font-medium text-platform-ink hover:text-platform-accent"
          >
            {row.siteName}
          </Link>
        ) : (
          <StatusPill tone="warn">No site</StatusPill>
        ),
    },
    {
      key: "address",
      header: "Address",
      hideBelow: "md",
      render: (row) => (
        <div className="min-w-0 font-mono text-[12px] text-platform-muted">
          <div className="truncate">{row.ipAddress ?? row.nasName ?? "—"}</div>
          <div className="mt-0.5 text-[11px] text-platform-faint">API port {row.apiPort}</div>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => {
        const state = routerState(row);
        return (
          <div>
            <StatusPill tone={state.tone}>{state.label}</StatusPill>
            <div className="mt-1 text-[11px] text-platform-faint">
              {checkedAt(row.healthCheckedAt)}
            </div>
          </div>
        );
      },
    },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (row) =>
        canManage ? (
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
            <button
              type="button"
              onClick={() => void check(row)}
              disabled={busy !== null}
              className={`text-[12.5px] font-medium text-platform-accent hover:underline disabled:opacity-50 ${platformFocusRing} rounded`}
            >
              {busy === row.id ? "Checking…" : "Check"}
            </button>
            <button
              type="button"
              onClick={() => openEdit(row)}
              disabled={busy !== null}
              className={`text-[12.5px] font-medium text-platform-muted hover:text-platform-ink disabled:opacity-50 ${platformFocusRing} rounded`}
            >
              Edit
            </button>
            <button
              type="button"
              onClick={() => void remove(row)}
              disabled={busy !== null}
              className={`text-[12.5px] font-medium text-platform-danger hover:underline disabled:opacity-50 ${platformFocusRing} rounded`}
            >
              Delete
            </button>
          </div>
        ) : (
          <span className="text-[12px] text-platform-faint">View only</span>
        ),
    },
  ];

  const modalOpen = draft !== null;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard label="Routers" value={summary.total} hint="Registered in this workspace" />
        <SummaryCard label="Working" value={summary.working} hint="Answered the last check" tone="ok" />
        <SummaryCard
          label="Offline"
          value={summary.offline}
          hint={summary.offline > 0 ? "Cannot be reached" : "None reported offline"}
          tone={summary.offline > 0 ? "danger" : "muted"}
        />
        <SummaryCard label="Not checked" value={summary.unchecked} hint="Press Check on a router" tone="muted" />
      </div>

      {error ? <FormError message={error} /> : null}
      {notice ? (
        <p role="status" className="rounded-xl border border-platform-ok/35 bg-platform-ok/10 px-3 py-2 text-[12.5px] text-platform-ok">
          {notice}
        </p>
      ) : null}

      {canManage ? (
        <Panel
          title="Local discovery agent"
          description="Discovery must run on the site LAN. Enroll a collector for a site, start the Go gateway on that LAN with the token, then choose the site and scan. The router is not changed."
        >
          {collectors.length === 0 ? (
            <p className="text-[12.5px] text-platform-muted">
              No collector enrolled yet. Create one below, then start it on the LAN host.
            </p>
          ) : (
            <div className="divide-y divide-platform-line rounded-xl border border-platform-line">
              {collectors.map((collector) => (
                <div key={collector.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-platform-ink">{collector.name}</div>
                    <div className="mt-0.5 text-[11px] text-platform-faint">
                      {sites.find((site) => site.id === collector.siteId)?.name ?? "Unknown site"}
                      {" · "}Token {collector.tokenPrefix}…{" · "}{collectorSeenAt(collector.lastSeenAt)}
                      {collector.version ? ` · ${collector.version}` : ""}
                    </div>
                  </div>
                  <StatusPill tone={collector.status === "online" ? "ok" : collector.status === "pending" ? "warn" : "neutral"}>
                    {collector.status}
                  </StatusPill>
                </div>
              ))}
            </div>
          )}
          <form onSubmit={(event) => void enrollCollector(event)} className="mt-3 flex flex-wrap items-end gap-2">
            <label className="min-w-[160px]">
              <span className="mb-1.5 block text-[12px] font-medium text-platform-muted">Site</span>
              <select
                required
                value={collectorSiteId || sites[0]?.id || ""}
                onChange={(event) => setCollectorSiteId(event.target.value)}
                className={FIELD}
              >
                <option value="">Choose a site</option>
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>{site.name}</option>
                ))}
              </select>
            </label>
            <label className="min-w-[180px] flex-1">
              <span className="mb-1.5 block text-[12px] font-medium text-platform-muted">Collector name</span>
              <input
                required
                value={collectorName}
                onChange={(event) => setCollectorName(event.target.value)}
                placeholder="Site LAN agent"
                className={FIELD}
              />
            </label>
            <button
              type="submit"
              disabled={collectorBusy || sites.length === 0}
              className={`${shellTokens.buttonSecondary} ${platformFocusRing} disabled:cursor-not-allowed disabled:opacity-50`}
            >
              {collectorBusy ? "Enrolling…" : "Create collector token"}
            </button>
          </form>
          {collectorError ? (
            <div className="mt-3">
              <FormError message={collectorError} />
            </div>
          ) : null}
          {collectorToken ? (
            <div className="mt-3 rounded-xl border border-platform-warn/35 bg-platform-warn/10 px-3 py-3 text-[12.5px] text-platform-ink">
              <p className="font-semibold">Copy this token now. It is shown once and cannot be read again.</p>
              <code className="mt-2 block break-all rounded-lg border border-platform-line bg-platform-panel px-3 py-2 font-mono text-[12px]">
                {collectorToken}
              </code>
              <p className="mt-2 text-[12px] text-platform-muted">
                On the LAN host, set TENVIK_COLLECTOR_PLATFORM_URL to this platform address and TENVIK_COLLECTOR_TOKEN to this token, then start tenvik-router-gateway.
              </p>
              <button
                type="button"
                onClick={() => setCollectorToken(null)}
                className={`mt-2 ${shellTokens.buttonSecondary} ${platformFocusRing}`}
              >
                I copied the token
              </button>
            </div>
          ) : null}
        </Panel>
      ) : null}

      {canManage ? (
        <Panel
          title="Find MikroTiks on your LAN"
          description="Run a private-range sweep through the local agent. Choose the site that has an online collector; the scan does not change the router."
        >
          <form onSubmit={(event) => void runScan(event)} className="flex flex-wrap items-end gap-2 border-b border-platform-line pb-3">
            <label className="min-w-[170px]">
              <span className="mb-1.5 block text-[12px] font-medium text-platform-muted">Site for this scan</span>
              <select
                value={discoverySiteId}
                onChange={(event) => setDiscoverySiteId(event.target.value)}
                className={FIELD}
              >
                <option value="">Choose a site</option>
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>{site.name}</option>
                ))}
              </select>
            </label>
            <label className="min-w-[220px] flex-1">
              <span className="mb-1.5 block text-[12px] font-medium text-platform-muted">Private range to scan</span>
              <input
                required
                value={discoveryRange}
                onChange={(event) => setDiscoveryRange(event.target.value)}
                placeholder="192.168.88.0/24"
                className={`${FIELD} font-mono`}
              />
            </label>
            <button
              type="submit"
              disabled={discoveryBusy || !discoveryRange.trim()}
              className={`${shellTokens.buttonPrimary} ${platformFocusRing} disabled:cursor-not-allowed disabled:opacity-50`}
            >
              {discoveryBusy ? "Scanning LAN…" : "Scan LAN"}
            </button>
          </form>
          {discoveryError ? (
            <div className="mt-3">
              <FormError message={discoveryError} />
            </div>
          ) : null}
          {discoveryResult ? (
            <div className="mt-3 space-y-2">
              {discoveryResult.status === "pending" ? (
                <p className="text-[12.5px] text-platform-muted">
                  {discoveryResult.collectors?.[0]?.detail ?? "Scan queued for the local collector."}
                  {" "}The agent will report when it finishes. Press Refresh after a few seconds.
                </p>
              ) : (
                <p className="text-[12.5px] text-platform-muted">
                  {discoveryResult.found ?? discoveryResult.devices?.length ?? 0} device(s) found.
                  {discoveryResult.collectors?.[0]?.detail ? ` ${discoveryResult.collectors[0].detail}` : ""}
                </p>
              )}
              {discoveryResult.status !== "pending" && (discoveryResult.devices ?? []).length === 0 ? (
                <p className="rounded-xl border border-platform-line px-3 py-3 text-[12.5px] text-platform-muted">
                  No MikroTik answered on that range. Check that the agent host is on the same LAN/VLAN and that the range includes the router address.
                </p>
              ) : discoveryResult.status === "pending" ? null : (
                <div className="divide-y divide-platform-line rounded-xl border border-platform-line">
                  {(discoveryResult.devices ?? []).map((device) => (
                    <div key={device.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-platform-ink">
                          {device.hostname ?? device.model ?? "MikroTik router"}
                        </div>
                        <div className="mt-0.5 text-[12px] text-platform-muted">
                          <span className="font-mono">{device.ipAddress ?? "unknown address"}</span>
                          {device.model ? ` · ${device.model}` : ""}
                          {device.osVersion ? ` · RouterOS ${device.osVersion}` : ""}
                          {device.apiPort ? ` · API ${device.apiPort}` : ""}
                        </div>
                        <div className="mt-0.5 text-[11px] text-platform-faint">
                          {discoveredRegistered(device)
                            ? "Already registered"
                            : device.status === "ignored"
                              ? "Ignored"
                              : "Ready to add"}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => pickDiscovered(device)}
                        disabled={discoveredRegistered(device) || sites.length === 0}
                        title={sites.length === 0 ? "Create a site first" : undefined}
                        className={`${shellTokens.buttonSecondary} ${platformFocusRing} disabled:cursor-not-allowed disabled:opacity-50`}
                      >
                        Use this router
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </Panel>
      ) : null}

      <Panel
        title="Discovered on the LAN"
        description="Devices reported by the local collector. Pick one to prefill the Add router form; discovery does not change the router."
      >
        {discoveredDevices.length === 0 ? (
          <p className="text-[12.5px] text-platform-muted">No devices reported yet.</p>
        ) : (
          <div className="divide-y divide-platform-line rounded-xl border border-platform-line">
            {discoveredDevices.map((device) => (
              <div key={device.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-platform-ink">
                    {device.hostname ?? device.model ?? "MikroTik router"}
                  </div>
                  <div className="mt-0.5 text-[12px] text-platform-muted">
                    <span className="font-mono">
                      {device.ipAddress ?? (device.macAddress ? `MAC ${device.macAddress}` : "unknown address")}
                    </span>
                    {device.ipAddress && device.macAddress ? ` · MAC ${device.macAddress}` : ""}
                    {device.model ? ` · ${device.model}` : ""}
                    {device.osVersion ? ` · RouterOS ${device.osVersion}` : ""}
                    {device.apiPort ? ` · API ${device.apiPort}` : ""}
                  </div>
                  <div className="mt-0.5 text-[11px] text-platform-faint">
                    {discoveredRegistered(device)
                      ? "Already registered"
                      : device.ipAddress
                        ? "Ready to add"
                        : "Found by MNDP without an IPv4 address. Platform API checks need an IP address or MAC-layer management."}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => pickDiscovered(device)}
                  disabled={!canManage || discoveredRegistered(device) || sites.length === 0 || !device.ipAddress}
                  title={
                    sites.length === 0
                      ? "Create a site first"
                      : !device.ipAddress
                        ? "API checks need an IP address or MAC-layer management"
                        : undefined
                  }
                  className={`${shellTokens.buttonSecondary} ${platformFocusRing} disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  Use this router
                </button>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel
        title="Registered routers"
        description="Routers are MikroTik devices assigned to a site. Check reads RouterOS live and saves the result."
        actions={
          canManage ? (
            <button
              type="button"
              onClick={openCreate}
              disabled={sites.length === 0}
              title={sites.length === 0 ? "Create a site first" : undefined}
              className={`${shellTokens.buttonPrimary} ${platformFocusRing} disabled:cursor-not-allowed disabled:opacity-50`}
            >
              <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                <path d="M10 4.5v11M4.5 10h11" />
              </svg>
              Add router
            </button>
          ) : undefined
        }
      >
        <div className="mb-2 flex flex-wrap items-center gap-2 border-b border-platform-line pb-3">
          <label className="relative min-w-[190px] max-w-sm flex-1">
            <span className="sr-only">Search routers</span>
            <svg
              aria-hidden
              viewBox="0 0 20 20"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-platform-faint"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            >
              <circle cx="8.5" cy="8.5" r="5.5" />
              <path d="m13 13 4 4" />
            </svg>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search name, address, site or OS"
              className={`${FIELD} pl-9`}
            />
          </label>
          <label className="min-w-[160px]">
            <span className="sr-only">Filter by site</span>
            <select
              value={siteFilter}
              onChange={(event) => setSiteFilter(event.target.value)}
              className={FIELD}
            >
              <option value="all">All sites</option>
              {sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
              <option value="none">No site</option>
            </select>
          </label>
          <button
            type="button"
            onClick={() =>
              void Promise.all([load(), loadCollectors(), loadDiscovery()])
            }
            disabled={loading}
            className={`${shellTokens.buttonSecondary} ${platformFocusRing} disabled:opacity-50`}
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          <span className="ml-auto text-[12px] text-platform-faint">
            {filtered.length} of {rows.length}
          </span>
        </div>

        {loading && rows.length === 0 ? (
          <p className="py-8 text-center text-[13px] text-platform-muted">Loading routers…</p>
        ) : (
          <DataTable
            columns={columns}
            rows={filtered}
            rowKey={(row) => row.id}
            caption="Registered routers"
            empty={
              <EmptyState
                title={rows.length === 0 ? "No routers yet" : "No routers match"}
                message={
                  rows.length === 0
                    ? "Add your first MikroTik router and assign it to a site."
                    : "Try another search or site filter."
                }
                action={
                  rows.length === 0 && canManage && sites.length > 0 ? (
                    <button
                      type="button"
                      onClick={openCreate}
                      className={`${shellTokens.buttonPrimary} ${platformFocusRing}`}
                    >
                      Add router
                    </button>
                  ) : undefined
                }
              />
            }
          />
        )}
      </Panel>

      {modalOpen && draft ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/45 p-4 backdrop-blur-sm"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && busy === null) setDraft(null);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="router-form-title"
            className="my-auto w-full max-w-2xl rounded-2xl border border-platform-line bg-platform-panel shadow-console"
          >
            <div className="flex items-start justify-between gap-3 border-b border-platform-line px-5 py-4">
              <div>
                <h2 id="router-form-title" className="text-[16px] font-semibold text-platform-ink">
                  {draft.id ? "Edit router" : "Add router"}
                </h2>
                <p className="mt-0.5 text-[12.5px] text-platform-muted">
                  RouterOS API connection details. Credentials are stored encrypted.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDraft(null)}
                disabled={busy !== null}
                aria-label="Close"
                className={`${shellTokens.iconButton} ${platformFocusRing}`}
              >
                <svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden>
                  <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              </button>
            </div>
            <form onSubmit={(event) => void save(event)} className="space-y-4 px-5 py-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-[13px] font-medium text-platform-ink">Router name</span>
                  <input
                    required
                    autoFocus
                    value={draft.name}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                    placeholder="Westlands Core"
                    className={FIELD}
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[13px] font-medium text-platform-ink">Site</span>
                  <select
                    required
                    value={draft.siteId}
                    onChange={(event) => setDraft({ ...draft, siteId: event.target.value })}
                    className={FIELD}
                  >
                    <option value="">Choose a site</option>
                    {sites.map((site) => (
                      <option key={site.id} value={site.id}>
                        {site.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block sm:col-span-2">
                  <span className="mb-1.5 block text-[13px] font-medium text-platform-ink">Address or hostname</span>
                  <input
                    required
                    value={draft.nasName}
                    onChange={(event) => setDraft({ ...draft, nasName: event.target.value })}
                    placeholder="192.168.50.1"
                    className={`${FIELD} font-mono`}
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[13px] font-medium text-platform-ink">RouterOS API port</span>
                  <input
                    required
                    type="number"
                    min="1"
                    max="65535"
                    value={draft.apiPort}
                    onChange={(event) => setDraft({ ...draft, apiPort: event.target.value })}
                    className={`${FIELD} font-mono`}
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[13px] font-medium text-platform-ink">RouterOS username</span>
                  <input
                    autoComplete="off"
                    value={draft.routerUsername}
                    onChange={(event) => setDraft({ ...draft, routerUsername: event.target.value })}
                    placeholder="admin"
                    className={FIELD}
                  />
                </label>
                <label className="block sm:col-span-2">
                  <span className="mb-1.5 block text-[13px] font-medium text-platform-ink">RouterOS password</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={draft.routerPassword}
                    onChange={(event) => setDraft({ ...draft, routerPassword: event.target.value })}
                    placeholder={draft.id ? "Leave blank to keep the saved password" : "Leave blank if no password is set"}
                    className={FIELD}
                  />
                  <span className="mt-1.5 block text-[12px] text-platform-muted">
                    On a new router, leave the password blank if its account has no password. When editing, leave it blank to keep the saved password.
                  </span>
                </label>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-platform-line pt-4">
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  disabled={busy !== null}
                  className={`${shellTokens.buttonSecondary} ${platformFocusRing}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy !== null || !draft.siteId}
                  className={`${shellTokens.buttonPrimary} ${platformFocusRing} disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  {busy !== null ? "Saving…" : draft.id ? "Save changes" : "Add router"}
                </button>
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </div>
  );
}
