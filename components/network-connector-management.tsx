"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button, Input } from "@/components/ui";
import { LocalSiteRuntimeStatus } from "@/components/local-site-runtime-status";

interface RouterOption {
  id: string;
  name: string;
  nasName: string;
  siteId: string | null;
}

interface SiteOption {
  id: string;
  name: string;
}

interface Connector {
  id: string;
  name: string;
  status: string;
  tokenPrefix: string;
  tokenExpiresAt: string;
  lastSeenAt: string | null;
  version: string | null;
  revokedAt: string | null;
  presence: "pending" | "online" | "offline" | "revoked";
  routers: Array<{ id: string; name: string; nasName: string }>;
}

interface DeviceAuthorization {
  userCode: string;
  expiresAt: string;
  expiresInSeconds: number;
  instructions: string;
  site: SiteOption;
}

export function NetworkConnectorManagement({
  sites,
  routers,
  canManage,
}: {
  sites: SiteOption[];
  routers: RouterOption[];
  canManage: boolean;
}) {
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [name, setName] = useState("");
  const [siteId, setSiteId] = useState(sites[0]?.id ?? "");
  const [routerIds, setRouterIds] = useState<string[]>([]);
  const [authorization, setAuthorization] = useState<DeviceAuthorization | null>(null);
  const [authorizedRouters, setAuthorizedRouters] = useState<RouterOption[]>([]);
  const [copied, setCopied] = useState(false);
  const [copiedRouterId, setCopiedRouterId] = useState<string | null>(null);
  const appRouter = useRouter();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const siteRouters = useMemo(
    () => routers.filter((router) => router.siteId === siteId),
    [routers, siteId],
  );

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/network/connectors", { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as {
        connectors?: Connector[];
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error ?? "Could not load connector status.");
      setConnectors(payload.connectors ?? []);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load connector status.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!sites.some((site) => site.id === siteId)) {
      setSiteId(sites[0]?.id ?? "");
      setRouterIds([]);
    }
  }, [sites, siteId]);

  function toggleRouter(id: string) {
    setRouterIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || !siteId || !name.trim() || routerIds.length === 0) return;

    setBusy(true);
    setError(null);
    setAuthorization(null);
    setAuthorizedRouters([]);
    setCopied(false);
    setCopiedRouterId(null);
    const routersIncluded = siteRouters.filter((router) => routerIds.includes(router.id));
    try {
      const response = await fetch("/api/network/site-runtime/device-authorizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ siteId, name: name.trim(), routerIds }),
      });
      const payload = await response.json().catch(() => ({})) as DeviceAuthorization & { error?: string };
      if (!response.ok || !payload.userCode) {
        throw new Error(payload.error ?? "Could not create the one-time setup code.");
      }
      setAuthorization(payload);
      setAuthorizedRouters(routersIncluded);
      setName("");
      setRouterIds([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the setup code.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(connector: Connector) {
    if (!window.confirm(`Revoke "${connector.name}"? Its cloud identity will stop working immediately.`)) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/network/connectors/${connector.id}`, { method: "DELETE" });
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not revoke the connector.");
      await load();
      appRouter.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not revoke the connector.");
    } finally {
      setBusy(false);
    }
  }

  async function copyCode() {
    if (!authorization?.userCode) return;
    try {
      await navigator.clipboard.writeText(authorization.userCode);
      setCopied(true);
    } catch {
      setCopied(false);
      setError("Clipboard access was unavailable. Select and copy the setup code manually.");
    }
  }

  async function copyRouterId(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedRouterId(id);
    } catch {
      setError("Clipboard access was unavailable. Select and copy the router UUID manually.");
    }
  }

  const onlineCount = connectors.filter((connector) => connector.presence === "online").length;

  return (
    <section className="mt-6 border-t border-zinc-800 pt-5">
      <LocalSiteRuntimeStatus />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Remote management connectors</h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-500">
            A Windows site service runs inside the router&apos;s private network and initiates outbound HTTPS to Tenvik. On the connector path, the setup assistant stores RouterOS credentials in protected Windows storage; cloud jobs contain typed operations, not router passwords.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" disabled={loading || busy} onClick={() => { void load(); appRouter.refresh(); }}>
            Refresh status
          </Button>
          <span className="rounded border border-zinc-700 px-2 py-1 text-[10px] uppercase tracking-wide text-zinc-400">
            {onlineCount} online / {connectors.length} enrolled
          </span>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-3 rounded border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </p>
      ) : null}

      {authorization ? (
        <div className="mt-4 rounded-panel border border-emerald-500/30 bg-emerald-500/5 p-4">
          <p className="text-xs font-semibold text-emerald-300">One-time setup code for {authorization.site.name}</p>
          <code className="mt-3 block break-all rounded bg-zinc-950 p-3 text-lg font-semibold tracking-[0.18em] text-zinc-100">
            {authorization.userCode}
          </code>
          <p className="mt-2 text-xs leading-5 text-zinc-400">
            Expires {new Date(authorization.expiresAt).toLocaleString()}. This code can be used once and cannot be retrieved again.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={copyCode}>{copied ? "Copied" : "Copy setup code"}</Button>
            <Button variant="ghost" onClick={() => { setAuthorization(null); setAuthorizedRouters([]); }}>Close</Button>
          </div>
          <div className="mt-4 space-y-2">
            <p className="text-xs font-semibold text-zinc-300">Router UUIDs to enter in the Windows setup assistant</p>
            {authorizedRouters.map((router) => (
              <div key={router.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-zinc-800 bg-zinc-950/70 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-xs text-zinc-200">{router.name}</p>
                  <code className="mt-1 block break-all text-[10px] text-zinc-500">{router.id}</code>
                </div>
                <Button variant="ghost" onClick={() => void copyRouterId(router.id)}>
                  {copiedRouterId === router.id ? "Copied" : "Copy UUID"}
                </Button>
              </div>
            ))}
          </div>
          <ol className="mt-3 list-decimal space-y-1 pl-4 text-xs leading-5 text-zinc-400">
            <li>Open the Tenvik desktop app on the Windows computer that can reach this site&apos;s routers.</li>
            <li>Choose <span className="text-zinc-200">Open setup assistant</span> in the local site-service panel.</li>
            <li>Enter this code. The assistant enrolls the site service and then lets you validate and save each router&apos;s private address and credentials locally.</li>
          </ol>
        </div>
      ) : null}

      {canManage ? (
        <form onSubmit={create} className="mt-4 rounded-panel border border-zinc-800 bg-zinc-900/50 p-4">
          <h3 className="text-xs font-semibold text-zinc-200">Create a one-time Windows setup code</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Input label="Site service name" name="connectorName" value={name} onChange={(event) => setName(event.target.value)} required placeholder="Main site service" />
            <label className="block">
              <span className="mb-2 block text-xs text-zinc-400">Site</span>
              <select
                value={siteId}
                onChange={(event) => { setSiteId(event.target.value); setRouterIds([]); }}
                required
                className="h-10 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 text-sm text-zinc-100"
              >
                <option value="">Choose a site</option>
                {sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
              </select>
            </label>
          </div>
          <div className="mt-3">
            <p className="mb-2 text-xs text-zinc-400">Routers this site service may manage</p>
            {siteRouters.length === 0 ? (
              <p className="text-xs text-zinc-500">Choose a site with active routers assigned to it.</p>
            ) : (
              <div className="grid max-h-40 gap-2 overflow-y-auto sm:grid-cols-2">
                {siteRouters.map((router) => (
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
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-zinc-500">The setup code expires after 10 minutes and is valid once.</p>
            <Button type="submit" disabled={busy || !name.trim() || !siteId || routerIds.length === 0}>
              {busy ? "Creating…" : "Create setup code"}
            </Button>
          </div>
        </form>
      ) : null}

      <div className="mt-4 divide-y divide-zinc-800 border-y border-zinc-800">
        {loading ? (
          <p className="py-4 text-xs text-zinc-500">Loading connector status…</p>
        ) : connectors.length === 0 ? (
          <p className="py-4 text-xs text-zinc-500">No Windows site services have enrolled yet.</p>
        ) : connectors.map((connector) => {
          const seen = connector.lastSeenAt ? new Date(connector.lastSeenAt) : null;
          return (
            <article key={connector.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-zinc-200">{connector.name}</p>
                  <span className={`rounded px-2 py-0.5 text-[10px] uppercase ${connector.presence === "online" ? "bg-emerald-500/10 text-emerald-400" : connector.presence === "revoked" ? "bg-rose-500/10 text-rose-400" : "bg-zinc-800 text-zinc-400"}`}>
                    {connector.presence}
                  </span>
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
              {canManage && connector.presence !== "revoked" ? (
                <Button variant="ghost" disabled={busy} onClick={() => void revoke(connector)}>
                  Revoke
                </Button>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
