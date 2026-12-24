"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Input } from "@/components/ui";
import { connectorPresence } from "@/lib/network/connector/presence";

interface RouterOption {
  id: string;
  name: string;
  nasName: string;
}

interface Connector {
  id: string;
  name: string;
  status: "pending" | "online" | "offline" | "revoked" | string;
  tokenPrefix: string;
  tokenExpiresAt: string;
  lastSeenAt: string | null;
  version: string | null;
  revokedAt: string | null;
  createdAt: string;
  /** Computed by the server from the check-in time. */
  presence?: "online" | "offline" | "pending" | "revoked";
  routers: RouterOption[];
}

export function NetworkConnectorManagement({
  routers,
  canManage,
}: {
  routers: RouterOption[];
  canManage: boolean;
}) {
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [name, setName] = useState("");
  const [routerIds, setRouterIds] = useState<string[]>([]);
  const [token, setToken] = useState<string | null>(null);
  const [tokenConnector, setTokenConnector] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/network/connectors", { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as {
        connectors?: Connector[];
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error ?? "Could not load connectors.");
      setConnectors(payload.connectors ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load connectors.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  function toggleRouter(id: string) {
    setRouterIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setToken(null);
    setTokenConnector(null);
    setCopied(false);
    try {
      const response = await fetch("/api/network/connectors", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name.trim(), routerIds, expiresInDays: 30 }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        connector?: Connector;
        token?: string;
        error?: string;
      };
      if (!response.ok || !payload.connector || !payload.token)
        throw new Error(payload.error ?? "The connector could not be enrolled.");
      setConnectors((current) => [payload.connector!, ...current]);
      setToken(payload.token);
      setTokenConnector(payload.connector.name);
      setName("");
      setRouterIds([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The connector could not be enrolled.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(connector: Connector) {
    if (!window.confirm(`Revoke ${connector.name}? Its cloud token will stop working immediately.`)) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/network/connectors/${connector.id}`, { method: "DELETE" });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "The connector could not be revoked.");
      setToken(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The connector could not be revoked.");
    } finally {
      setBusy(false);
    }
  }

  async function copyToken() {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      setCopied(false);
      setError("Clipboard access was unavailable. Select and copy the one-time token manually.");
    }
  }

  return (
    <section className="mt-6 border-t border-zinc-800 pt-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Remote management connectors</h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-500">
            A connector runs inside the site network and keeps an outbound HTTPS connection to Tenvik.
            Bind each router to one connector. RouterOS credentials stay on the local machine.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" disabled={loading || busy} onClick={() => void load()}>
            Refresh status
          </Button>
          <span className="rounded border border-zinc-700 px-2 py-1 text-[10px] uppercase tracking-wide text-zinc-400">
            {connectors.length} connected
          </span>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-3 rounded border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </p>
      )}

      {token && (
        <div className="mt-4 rounded-panel border border-emerald-500/30 bg-emerald-500/5 p-4">
          <p className="text-xs font-semibold text-emerald-400">One-time connector token — {tokenConnector}</p>
          <p className="mt-1 text-xs leading-5 text-zinc-400">
            Copy this now. Tenvik stores only its hash and cannot show it again. Paste it into the connector&apos;s hidden enrollment prompt on the local Windows machine.
          </p>
          <code className="mt-3 block break-all rounded bg-zinc-950 p-3 text-xs text-zinc-200">{token}</code>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={copyToken}>{copied ? "Copied" : "Copy token"}</Button>
            <Button variant="ghost" onClick={() => setToken(null)}>I have saved it</Button>
          </div>
        </div>
      )}

      {canManage && (
        <form onSubmit={create} className="mt-4 rounded-panel border border-zinc-800 bg-zinc-900/50 p-4">
          <h3 className="text-xs font-semibold text-zinc-200">Enrol a Windows connector</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Input label="Connector name" name="connectorName" value={name} onChange={(event) => setName(event.target.value)} required placeholder="Main site connector" />
            <div>
              <p className="mb-2 text-xs text-zinc-400">Routers this connector may manage</p>
              {routers.length === 0 ? (
                <p className="text-xs text-zinc-500">Register a MikroTik router first.</p>
              ) : (
                <div className="max-h-36 space-y-2 overflow-y-auto">
                  {routers.map((router) => (
                    <label key={router.id} className="flex items-center gap-2 text-xs text-zinc-300">
                      <input
                        type="checkbox"
                        checked={routerIds.includes(router.id)}
                        onChange={() => toggleRouter(router.id)}
                        className="accent-emerald-500"
                      />
                      <span>{router.name}</span>
                      <span className="font-mono text-zinc-500">{router.nasName}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-zinc-500">Credential expires after 30 days. Revoke it immediately if the machine is lost.</p>
            <Button type="submit" disabled={busy || !name.trim() || routerIds.length === 0}>
              {busy ? "Enrolling…" : "Create connector"}
            </Button>
          </div>
        </form>
      )}

      <div className="mt-4 divide-y divide-zinc-800 border-y border-zinc-800">
        {loading ? (
          <p className="py-4 text-xs text-zinc-500">Loading connector status…</p>
        ) : connectors.length === 0 ? (
          <p className="py-4 text-xs text-zinc-500">No management connectors set up.</p>
        ) : connectors.map((connector) => {
          const seen = connector.lastSeenAt ? new Date(connector.lastSeenAt) : null;
          // One rule for presence, shared with the server and the wiring path.
          const status = connector.presence ?? connectorPresence(connector);
          return (
            <article key={connector.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-zinc-200">{connector.name}</p>
                  <span className={`rounded px-2 py-0.5 text-[10px] uppercase ${status === "online" ? "bg-emerald-500/10 text-emerald-400" : status === "revoked" ? "bg-rose-500/10 text-rose-400" : "bg-zinc-800 text-zinc-400"}`}>{status}</span>
                </div>
                <p className="mt-1 text-xs text-zinc-500">
                  {connector.routers.map((router) => router.name).join(", ") || "No router bindings"}
                  {connector.version ? ` · v${connector.version}` : ""}
                </p>
                <p className="mt-1 font-mono text-[10px] text-zinc-600">
                  {connector.tokenPrefix} · expires {new Date(connector.tokenExpiresAt).toLocaleString()}
                  {seen ? ` · last seen ${seen.toLocaleString()}` : " · never checked in"}
                </p>
              </div>
              {canManage && status !== "revoked" && (
                <Button variant="ghost" disabled={busy} onClick={() => void revoke(connector)}>
                  Revoke
                </Button>
              )}
            </article>
          );
        })}
      </div>

      <div className="mt-4 rounded-panel border border-zinc-800 p-4">
        <h3 className="text-xs font-semibold text-zinc-200">Local Windows setup</h3>
        <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs leading-5 text-zinc-500">
          <li>Install the Windows connector package on a machine that can reach the router&apos;s management LAN.</li>
          <li>Create a connector above and copy its one-time token.</li>
          <li>Run the packaged enrollment script as Administrator and paste the token when prompted.</li>
          <li>Provision each bound router locally with its Tenvik router ID, private LAN address and RouterOS credentials. The password prompt is hidden.</li>
          <li>Keep RouterOS API access on the trusted LAN; do not expose it to the public internet.</li>
        </ol>
      </div>
    </section>
  );
}
