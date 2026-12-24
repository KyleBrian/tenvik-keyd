"use client";

import Link from "next/link";

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Input } from "@/components/ui";
import { LocalSiteRuntimeStatus } from "@/components/local-site-runtime-status";
import { connectorPresence } from "@/lib/network/connector/presence";

interface RouterOption {
  id: string;
  siteId: string | null;
  name: string;
  nasName: string;
}

interface SiteOption {
  id: string;
  name: string;
}

interface ConnectorView {
  id: string;
  name: string;
  tokenPrefix: string;
  status: string;
  tokenExpiresAt: string;
  lastSeenAt: string | null;
  version: string | null;
  revokedAt: string | null;
  /** Computed by the server from the check-in time. */
  presence?: "online" | "offline" | "pending" | "revoked";
  createdAt: string;
  routers: RouterOption[];
}

export function NetworkConnectors({
  routers,
  sites,
  canManage,
}: {
  routers: RouterOption[];
  sites: SiteOption[];
  canManage: boolean;
}) {
  const [connectors, setConnectors] = useState<ConnectorView[]>([]);
  const [selectedRouterIds, setSelectedRouterIds] = useState<string[]>([]);
  const [selectedSiteId, setSelectedSiteId] = useState(sites[0]?.id ?? "");
  const [name, setName] = useState("Main site connector");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deviceCode, setDeviceCode] = useState<{ code: string; expiresAt: string; siteName: string; routerIds: string[] } | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const siteRouters = routers.filter((router) => router.siteId === selectedSiteId);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/network/connectors", { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as {
        connectors?: ConnectorView[];
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error ?? "Could not load site connectors.");
      setConnectors(payload.connectors ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load site connectors.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function toggleRouter(id: string) {
    setSelectedRouterIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  async function enrol() {
    if (!canManage || !name.trim() || !selectedSiteId || selectedRouterIds.length === 0) return;
    setBusy(true);
    setError(null);
    setDeviceCode(null);
    setCodeCopied(false);
    try {
      const response = await fetch("/api/network/site-runtime/device-authorizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          siteId: selectedSiteId,
          name: name.trim(),
          routerIds: selectedRouterIds,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        userCode?: string;
        expiresAt?: string;
        site?: { id: string; name: string };
        error?: string;
        message?: string;
      };
      if (!response.ok || !payload.userCode || !payload.expiresAt) {
        throw new Error(payload.message ?? payload.error ?? "The Tenvik site runtime could not be enrolled.");
      }
      setDeviceCode({ code: payload.userCode, expiresAt: payload.expiresAt, siteName: payload.site?.name ?? "Selected site", routerIds: [...selectedRouterIds] });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The connector could not be enrolled.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(connector: ConnectorView) {
    if (!canManage || connector.revokedAt) return;
    if (!window.confirm(`Revoke ${connector.name}? Its cloud token will stop working immediately.`)) return;
    setRevokingId(connector.id);
    setError(null);
    try {
      const response = await fetch(`/api/network/connectors/${connector.id}`, {
        method: "DELETE",
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "The connector could not be revoked.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The connector could not be revoked.");
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <Card
      title="Site management connectors"
      description="A Windows service on your network keeps an outbound HTTPS link, so bound routers never expose RouterOS to the internet."
    >
      <LocalSiteRuntimeStatus />
      {loading ? (
        <p className="text-xs text-zinc-500">Loading connectors…</p>
      ) : connectors.length === 0 ? (
        <p className="text-xs text-zinc-500">No management connectors are set up yet.</p>
      ) : (
        <ul className="space-y-2">
          {connectors.map((connector) => {
            // A stored "online" from an old check-in is not online. The
            // stale row must read the same way everywhere.
            const presence = connector.presence ?? connectorPresence(connector);
            return (
            <li key={connector.id} className="rounded-panel border border-zinc-800 bg-zinc-950/60 p-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium text-zinc-100">{connector.name}</p>
                    <span className={`rounded px-2 py-0.5 text-[10px] uppercase ${
                      presence === "revoked"
                        ? "bg-rose-500/10 text-rose-400"
                        : presence === "online"
                          ? "bg-emerald-500/10 text-emerald-400"
                          : "bg-zinc-800 text-zinc-400"
                    }`}>
                      {presence}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-zinc-500">
                    {connector.tokenPrefix} · Runtime {connector.version ?? "not reported"} · Expires {new Date(connector.tokenExpiresAt).toLocaleDateString()}
                  </p>
                  <div className="mt-1 space-y-1 text-[11px] text-zinc-400">
                    <p>Bound routers:</p>
                    {connector.routers.map((router) => (
                      <p key={router.id}>
                        {router.name} ({router.nasName}) · <code className="break-all text-zinc-500">{router.id}</code>
                      </p>
                    ))}
                    {connector.routers.length === 0 && <p>None</p>}
                  </div>
                  <p className="mt-1 text-[11px] text-zinc-500">
                    {connector.lastSeenAt
                      ? `Last check-in ${new Date(connector.lastSeenAt).toLocaleString()}${
                          presence === "offline" ? " — not recent, so it reads as offline" : ""
                        }`
                      : "The service has not checked in yet"}
                  </p>
                </div>
                {canManage && !connector.revokedAt && (
                  <Button
                    variant="danger"
                    disabled={revokingId === connector.id}
                    onClick={() => void revoke(connector)}
                  >
                    {revokingId === connector.id ? "Revoking…" : "Revoke"}
                  </Button>
                )}
              </div>
            </li>
            );
          })}
        </ul>
      )}

      {canManage && (
        <div className="mt-5 border-t border-zinc-800 pt-4">
          <h3 className="text-sm font-medium text-zinc-100">Set up one Tenvik site runtime</h3>
          <p className="mt-1 text-xs leading-5 text-zinc-500">
            Approve a short-lived setup code for this site and router scope. The Windows assistant exchanges it directly for separate protected service identities; long-lived credentials are never shown in this dashboard.
          </p>
          {sites.length === 0 ? (
            <p className="mt-3 text-xs text-amber-400">Create an active site before setting up its Tenvik runtime.</p>
          ) : (
            <>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="block text-xs text-zinc-400">
                  ISP site
                  <select value={selectedSiteId} onChange={(event) => { setSelectedSiteId(event.target.value); setSelectedRouterIds([]); }} className="mt-1 w-full rounded-panel border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100">
                    {sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
                  </select>
                </label>
                <Input
                  label="Site runtime name"
                  name="connectorName"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Main office"
                />
              </div>
              {siteRouters.length === 0 ? (
                <p className="mt-3 text-xs text-amber-400">Add a router to this site above. The setup code will be bound to that router.</p>
              ) : (
                <>
                  <div className="mt-3">
                    <p className="mb-2 text-xs font-medium text-zinc-400">Routers this computer may manage</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {siteRouters.map((router) => (
                        <label key={router.id} className="flex items-start gap-2 rounded-panel border border-zinc-800 px-3 py-2 text-xs text-zinc-300">
                          <input
                            type="checkbox"
                            checked={selectedRouterIds.includes(router.id)}
                            onChange={() => toggleRouter(router.id)}
                            className="mt-0.5 accent-emerald-500"
                          />
                          <span>{router.name} <span className="text-zinc-500">({router.nasName})</span></span>
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="mt-3">
                    <Button onClick={() => void enrol()} disabled={busy || !name.trim() || !selectedSiteId || selectedRouterIds.length === 0}>
                      {busy ? "Creating approval code…" : "Create one-time setup code"}
                    </Button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {deviceCode && (
        <div className="mt-4 rounded-panel border border-emerald-500/30 bg-emerald-500/5 p-4">
          <p className="text-xs font-semibold text-emerald-300">One-time Windows setup code</p>
          <p className="mt-1 text-[11px] leading-5 text-zinc-400">
            This code is bound to {deviceCode.siteName} and the router allowlist below. It expires at {new Date(deviceCode.expiresAt).toLocaleTimeString()} and can be exchanged once, with a short encrypted retry window if the response is interrupted.
          </p>
          <div className="mt-3 space-y-2">
            <p className="text-[11px] font-medium text-zinc-300">Router ID for the Windows assistant</p>
            {deviceCode.routerIds.map((id) => (
              <div key={id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-zinc-950 px-3 py-2">
                <div>
                  <p className="text-xs text-zinc-200">{routers.find((router) => router.id === id)?.name ?? "Router"}</p>
                  <code className="break-all text-[10px] text-zinc-500">{id}</code>
                </div>
                <Button variant="secondary" onClick={() => void navigator.clipboard.writeText(id)}>Copy router ID</Button>
              </div>
            ))}
          </div>
          <code className="mt-3 block rounded bg-zinc-950 p-3 text-center text-xl font-semibold tracking-[0.2em] text-zinc-100">{deviceCode.code.match(/.{1,4}/g)?.join("-")}</code>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button onClick={() => { void navigator.clipboard.writeText(deviceCode.code); setCodeCopied(true); }}>
              {codeCopied ? "Setup code copied" : "Copy setup code"}
            </Button>
            <Button variant="secondary" onClick={() => {
              const lines = [
                `Tenvik one-time setup code`,
                `Site: ${deviceCode.siteName}`,
                `Code: ${deviceCode.code.match(/.{1,4}/g)?.join("-")}`,
                `Raw code: ${deviceCode.code}`,
                `Expires: ${new Date(deviceCode.expiresAt).toLocaleString()}`,
                ``,
                `Router IDs:`,
                ...deviceCode.routerIds.map((id) => `  - ${routers.find((router) => router.id === id)?.name ?? "Router"}: ${id}`),
              ];
              const blob = new Blob([lines.join("\n")], { type: "text/plain" });
              const url = URL.createObjectURL(blob);
              const link = document.createElement("a");
              link.href = url;
              link.download = `tenvik-setup-code-${deviceCode.siteName.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.txt`;
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
              URL.revokeObjectURL(url);
            }}>
              Save setup code
            </Button>
          </div>
          <div className="mt-4 space-y-2 text-xs leading-5 text-zinc-400">
            <p>1. Open the Tenvik Windows desktop application on the computer connected to this site&apos;s LAN.</p>
            <p>2. Open the elevated setup assistant and enter this code. It stores the separate service identities in protected Windows storage.</p>
            <p>3. When asked for a router, paste the router ID shown above, then enter its LAN address and RouterOS credentials directly in the assistant. Those credentials stay on this computer.</p>
            <p>4. Continue with router validation and discovery. Do not share this code; anyone holding it can complete this one-time enrollment during its validity window.</p>
          </div>
          <p className="mt-4 text-xs">
            <Link href="/dashboard/network" className="font-medium text-emerald-400 underline underline-offset-2">
              Continue to network discovery and device adoption
            </Link>
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          {error}
        </p>
      )}
    </Card>
  );
}
