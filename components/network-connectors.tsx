"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Input } from "@/components/ui";

interface RouterOption {
  id: string;
  name: string;
  nasName: string;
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
  createdAt: string;
  routers: RouterOption[];
}

const CONNECTOR_WORKFLOW =
  "https://github.com/KyleBrian/tenvik-keyd/actions/workflows/routeros-connector-windows.yml";

export function NetworkConnectors({
  routers,
  canManage,
}: {
  routers: RouterOption[];
  canManage: boolean;
}) {
  const [connectors, setConnectors] = useState<ConnectorView[]>([]);
  const [selectedRouterIds, setSelectedRouterIds] = useState<string[]>([]);
  const [name, setName] = useState("Main site connector");
  const [expiresInDays, setExpiresInDays] = useState("30");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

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
    if (!canManage || !name.trim() || selectedRouterIds.length === 0) return;
    setBusy(true);
    setError(null);
    setToken(null);
    setTokenCopied(false);
    try {
      const response = await fetch("/api/network/connectors", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          routerIds: selectedRouterIds,
          expiresInDays: Number(expiresInDays),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        token?: string;
        error?: string;
        message?: string;
      };
      if (!response.ok || !payload.token) {
        throw new Error(payload.message ?? payload.error ?? "The connector could not be enrolled.");
      }
      setToken(payload.token);
      setSelectedRouterIds([]);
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
      description="A Windows service inside the ISP network keeps an outbound HTTPS connection to Tenvik. It lets the cloud dashboard manage bound routers without exposing RouterOS API ports to the public internet."
    >
      {loading ? (
        <p className="text-xs text-zinc-500">Loading connectors…</p>
      ) : connectors.length === 0 ? (
        <p className="text-xs text-zinc-500">No management connectors are enrolled yet.</p>
      ) : (
        <ul className="space-y-2">
          {connectors.map((connector) => (
            <li key={connector.id} className="rounded-panel border border-zinc-800 bg-zinc-950/60 p-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium text-zinc-100">{connector.name}</p>
                    <span className={`rounded px-2 py-0.5 text-[10px] uppercase ${
                      connector.revokedAt
                        ? "bg-rose-500/10 text-rose-400"
                        : connector.status === "online"
                          ? "bg-emerald-500/10 text-emerald-400"
                          : "bg-zinc-800 text-zinc-400"
                    }`}>
                      {connector.revokedAt ? "revoked" : connector.status}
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
                      ? `Last check-in ${new Date(connector.lastSeenAt).toLocaleString()}`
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
          ))}
        </ul>
      )}

      {canManage && (
        <div className="mt-5 border-t border-zinc-800 pt-4">
          <h3 className="text-sm font-medium text-zinc-100">Enrol a Windows connector</h3>
          <p className="mt-1 text-xs leading-5 text-zinc-500">
            Create one connector identity for a site computer and bind it to the routers it is allowed to manage. The token is shown once and stored as a hash.
          </p>
          {routers.length === 0 ? (
            <p className="mt-3 text-xs text-amber-400">Register a router before enrolling a management connector.</p>
          ) : (
            <>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Input
                  label="Connector name"
                  name="connectorName"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Main office connector"
                />
                <Input
                  label="Token expiry (days)"
                  name="expiresInDays"
                  type="number"
                  value={expiresInDays}
                  onChange={(event) => setExpiresInDays(event.target.value)}
                  placeholder="30"
                />
              </div>
              <div className="mt-3">
                <p className="mb-2 text-xs font-medium text-zinc-400">Routers this connector may manage</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {routers.map((router) => (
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
                <Button onClick={() => void enrol()} disabled={busy || !name.trim() || selectedRouterIds.length === 0}>
                  {busy ? "Enrolling…" : "Create connector and show token"}
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {token && (
        <div className="mt-4 rounded-panel border border-amber-500/30 bg-amber-500/5 p-4">
          <p className="text-xs font-semibold text-amber-300">Copy this connector token now — it cannot be retrieved again</p>
          <code className="mt-2 block break-all rounded bg-zinc-950 p-3 text-xs text-zinc-200">{token}</code>
          <Button
            className="mt-3"
            onClick={() => {
              void navigator.clipboard.writeText(token);
              setTokenCopied(true);
            }}
          >
            {tokenCopied ? "Copied token" : "Copy token"}
          </Button>
          <div className="mt-4 space-y-2 text-xs leading-5 text-zinc-400">
            <p>1. Download the latest successful Windows x64 connector package from <a className="text-emerald-400 underline" href={CONNECTOR_WORKFLOW} target="_blank" rel="noreferrer">the connector workflow</a> (artifact: <code>tenvik-routeros-connector-win-x64-installer</code>).</p>
            <p>2. Extract it on a Windows computer connected to the routers&apos; private LAN. Open PowerShell as Administrator and run <code>.&#92;install.ps1</code>.</p>
            <p>3. Run <code>.&#92;enroll.ps1</code> and paste the token when prompted. Do not put the token in a command-line argument.</p>
            <p>4. For each bound router, run <code>.&#92;Tenvik.RouterConnector.Worker.exe --provision-router</code>. Enter the router UUID, private LAN address, API port 8728, username and password, then confirm <code>TRUSTED-LAN</code>.</p>
            <p>5. Restart the Windows service. Return here and wait for its status to become online.</p>
          </div>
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
