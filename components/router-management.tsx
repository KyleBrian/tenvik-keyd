"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

type Site = { id: string; name: string };
type RouterRow = {
  id: string;
  name: string;
  nasName: string | null;
  ipAddress: string | null;
  routerUsername: string | null;
  apiPort: number;
  coaPort: number;
  healthStatus: string | null;
  healthCheckedAt: string | null;
  osVersion: string | null;
  vendor: string | null;
  siteId: string | null;
  siteName: string | null;
  hasRouterPassword: boolean;
  hasRadiusSecret: boolean;
  radiusServerIp: string | null;
};
type RouterDraft = {
  id?: string;
  name: string;
  nasName: string;
  siteId: string;
  routerUsername: string;
  routerPassword: string;
  radiusSecret: string;
  radiusServerIp: string;
  apiPort: string;
  coaPort: string;
};

const emptyDraft: RouterDraft = {
  name: "",
  nasName: "",
  siteId: "",
  routerUsername: "",
  routerPassword: "",
  radiusSecret: "",
  radiusServerIp: "",
  apiPort: "8728",
  coaPort: "3799",
};

function statusLabel(status: string | null) {
  switch (status) {
    case "online": return "Online";
    case "offline": return "Offline";
    case "degraded": return "Degraded";
    default: return "Not checked";
  }
}

function statusClass(status: string | null) {
  switch (status) {
    case "online": return "bg-emerald-400";
    case "offline": return "bg-rose-400";
    case "degraded": return "bg-amber-400";
    default: return "bg-zinc-500";
  }
}

export function RouterManagement({ sites }: { sites: Site[] }) {
  const router = useRouter();
  const [rows, setRows] = useState<RouterRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState<RouterDraft | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/network/devices", { cache: "no-store" });
      const payload = await response.json().catch(() => ({})) as { devices?: RouterRow[]; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not load routers.");
      setRows(payload.devices ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load routers.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((row) =>
      [row.name, row.nasName, row.ipAddress, row.siteName, row.osVersion]
        .some((value) => value?.toLowerCase().includes(needle)),
    );
  }, [rows, query]);

  function openCreate() {
    setError(null);
    setDraft({ ...emptyDraft, siteId: sites[0]?.id ?? "" });
  }

  function openEdit(row: RouterRow) {
    setError(null);
    setDraft({
      id: row.id,
      name: row.name,
      nasName: row.nasName ?? row.ipAddress ?? "",
      siteId: row.siteId ?? "",
      routerUsername: row.routerUsername ?? "",
      routerPassword: "",
      radiusSecret: "",
      radiusServerIp: row.radiusServerIp ?? "",
      apiPort: String(row.apiPort),
      coaPort: String(row.coaPort),
    });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    if (!draft.siteId) {
      setError("Create a site first, then assign the router to it.");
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
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not save router.");

      if (draft.id) {
        const siteData = new FormData();
        siteData.set("siteId", draft.siteId);
        siteData.set("returnTo", "/dashboard/network");
        const siteResponse = await fetch(`/api/network/routers/${draft.id}/site`, {
          method: "POST",
          body: siteData,
        });
        if (!siteResponse.ok) throw new Error("Router details were saved, but its site could not be updated.");
      }

      setDraft(null);
      setNotice(draft.id ? "Router updated." : "Router added.");
      await load();
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save router.");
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
      const payload = await response.json().catch(() => ({})) as { summary?: string; error?: string; detail?: string };
      if (!response.ok) throw new Error(payload.error ?? "The router check could not run.");
      setNotice([payload.summary, payload.detail].filter(Boolean).join(" "));
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The router check could not run.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(row: RouterRow) {
    if (!window.confirm(`Delete router "${row.name}"? This removes its router record from this workspace.`)) return;
    setBusy(row.id);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/network/devices/${row.id}`, { method: "DELETE" });
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not delete router.");
      setNotice("Router deleted.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete router.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-zinc-100">Routers</h2>
          <p className="mt-1 text-sm text-zinc-400">Registered MikroTik devices and their site assignments.</p>
        </div>
        <button type="button" onClick={openCreate} disabled={sites.length === 0}
          className="inline-flex h-9 items-center gap-2 rounded-md bg-emerald-500 px-3.5 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50">
          <span aria-hidden className="text-lg leading-none">+</span> Add router
        </button>
      </div>

      {sites.length === 0 ? (
        <p className="border-l-2 border-amber-400 px-3 py-2 text-sm text-amber-300">Create a site before adding a router. Open Sites to create the router&apos;s location.</p>
      ) : null}
      {error ? <p role="alert" className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{error}</p> : null}
      {notice ? <p role="status" className="rounded-md border border-emerald-500/25 bg-emerald-500/[0.07] px-3 py-2 text-sm text-emerald-300">{notice}</p> : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="relative min-w-[220px] flex-1 sm:max-w-sm">
          <span className="sr-only">Search routers</span>
          <svg aria-hidden viewBox="0 0 20 20" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8.5" cy="8.5" r="5.5"/><path d="m13 13 4 4"/></svg>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search routers, hosts or sites"
            className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-900/70 pl-9 pr-3 text-sm text-zinc-100 outline-none placeholder:text-zinc-500 focus:border-emerald-500/60" />
        </label>
        <div className="flex items-center gap-3 text-xs text-zinc-500">
          <span>{rows.length} {rows.length === 1 ? "router" : "routers"}</span>
          <button type="button" onClick={() => void load()} disabled={loading} className="font-medium text-zinc-300 hover:text-white disabled:opacity-50">
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-left text-sm">
            <thead className="border-b border-zinc-800 bg-zinc-900/70 text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-400">
              <tr>
                <th className="px-4 py-3">Router</th>
                <th className="px-4 py-3">Site</th>
                <th className="px-4 py-3">Endpoint</th>
                <th className="px-4 py-3">API</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">RouterOS</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {loading && rows.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-sm text-zinc-500">Loading registered routers…</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center">
                  <p className="text-sm font-medium text-zinc-300">{rows.length ? "No routers match this search" : "No routers registered yet"}</p>
                  <p className="mt-1 text-xs text-zinc-500">{rows.length ? "Try another router, host or site name." : "Add your first MikroTik router to start managing the network."}</p>
                </td></tr>
              ) : filtered.map((row) => (
                <tr key={row.id} className="transition-colors hover:bg-zinc-900/45">
                  <td className="px-4 py-3.5">
                    <div className="font-medium text-zinc-100">{row.name}</div>
                    <div className="mt-0.5 text-xs text-zinc-500">{row.vendor ?? "MikroTik"}</div>
                  </td>
                  <td className="px-4 py-3.5 text-zinc-300">{row.siteName ?? <span className="text-amber-400">Unassigned</span>}</td>
                  <td className="px-4 py-3.5 font-mono text-xs text-zinc-300">{row.ipAddress ?? row.nasName ?? "—"}</td>
                  <td className="px-4 py-3.5 font-mono text-xs text-zinc-400">{row.apiPort}</td>
                  <td className="px-4 py-3.5">
                    <span className="inline-flex items-center gap-2 text-xs text-zinc-300">
                      <span className={`h-1.5 w-1.5 rounded-full ${statusClass(row.healthStatus)}`} />
                      {statusLabel(row.healthStatus)}
                    </span>
                    {row.healthCheckedAt ? <div className="mt-1 text-[10px] text-zinc-500">{new Date(row.healthCheckedAt).toLocaleString()}</div> : null}
                  </td>
                  <td className="px-4 py-3.5 text-xs text-zinc-400">{row.osVersion ?? "—"}</td>
                  <td className="px-4 py-3.5">
                    <div className="flex items-center justify-end gap-3 whitespace-nowrap">
                      <button type="button" onClick={() => void check(row)} disabled={busy === row.id} className="text-xs font-medium text-emerald-400 hover:text-emerald-300 disabled:opacity-50">{busy === row.id ? "Working…" : "Check"}</button>
                      <button type="button" onClick={() => openEdit(row)} disabled={busy === row.id} className="text-xs font-medium text-zinc-300 hover:text-white disabled:opacity-50">Edit</button>
                      <button type="button" onClick={() => void remove(row)} disabled={busy === row.id} className="text-xs font-medium text-rose-400 hover:text-rose-300 disabled:opacity-50">Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {draft ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/70 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && busy === null) setDraft(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="router-form-title" className="my-auto w-full max-w-2xl rounded-xl border border-zinc-700 bg-zinc-950 shadow-2xl">
            <div className="flex items-start justify-between border-b border-zinc-800 px-5 py-4">
              <div>
                <h3 id="router-form-title" className="text-base font-semibold text-zinc-100">{draft.id ? "Edit router" : "Add router"}</h3>
                <p className="mt-1 text-xs text-zinc-400">RouterOS API connection and RADIUS details.</p>
              </div>
              <button type="button" onClick={() => setDraft(null)} disabled={busy !== null} aria-label="Close" className="rounded-md px-2 py-1 text-zinc-400 hover:bg-zinc-900 hover:text-white">✕</button>
            </div>
            <form onSubmit={(event) => void save(event)} className="space-y-4 px-5 py-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1.5 text-xs font-medium text-zinc-300">Router name
                  <input required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="e.g. Westlands Core" className="h-10 w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 text-sm text-zinc-100 outline-none focus:border-emerald-500/70" />
                </label>
                <label className="space-y-1.5 text-xs font-medium text-zinc-300">Site
                  <select required value={draft.siteId} onChange={(event) => setDraft({ ...draft, siteId: event.target.value })} className="h-10 w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 text-sm text-zinc-100 outline-none focus:border-emerald-500/70">
                    <option value="">Choose a site</option>
                    {sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
                  </select>
                </label>
                <label className="space-y-1.5 text-xs font-medium text-zinc-300 sm:col-span-2">Router address / hostname
                  <input required value={draft.nasName} onChange={(event) => setDraft({ ...draft, nasName: event.target.value })} placeholder="192.168.50.1" className="h-10 w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 font-mono text-sm text-zinc-100 outline-none focus:border-emerald-500/70" />
                </label>
                <label className="space-y-1.5 text-xs font-medium text-zinc-300">RouterOS API port
                  <input required type="number" min="1" max="65535" value={draft.apiPort} onChange={(event) => setDraft({ ...draft, apiPort: event.target.value })} className="h-10 w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 font-mono text-sm text-zinc-100 outline-none focus:border-emerald-500/70" />
                </label>
                <label className="space-y-1.5 text-xs font-medium text-zinc-300">RADIUS CoA port
                  <input required type="number" min="1" max="65535" value={draft.coaPort} onChange={(event) => setDraft({ ...draft, coaPort: event.target.value })} className="h-10 w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 font-mono text-sm text-zinc-100 outline-none focus:border-emerald-500/70" />
                </label>
                <label className="space-y-1.5 text-xs font-medium text-zinc-300">RouterOS username
                  <input autoComplete="off" value={draft.routerUsername} onChange={(event) => setDraft({ ...draft, routerUsername: event.target.value })} placeholder="API user" className="h-10 w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 text-sm text-zinc-100 outline-none focus:border-emerald-500/70" />
                </label>
                <label className="space-y-1.5 text-xs font-medium text-zinc-300">RouterOS password
                  <input type="password" autoComplete="new-password" value={draft.routerPassword} onChange={(event) => setDraft({ ...draft, routerPassword: event.target.value })} placeholder={draft.id && "Leave blank to keep current"} className="h-10 w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 text-sm text-zinc-100 outline-none focus:border-emerald-500/70" />
                </label>
                <label className="space-y-1.5 text-xs font-medium text-zinc-300">RADIUS server address
                  <input value={draft.radiusServerIp} onChange={(event) => setDraft({ ...draft, radiusServerIp: event.target.value })} placeholder="RADIUS server IP" className="h-10 w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 text-sm text-zinc-100 outline-none focus:border-emerald-500/70" />
                </label>
                <label className="space-y-1.5 text-xs font-medium text-zinc-300">RADIUS shared secret
                  <input type="password" autoComplete="new-password" value={draft.radiusSecret} onChange={(event) => setDraft({ ...draft, radiusSecret: event.target.value })} placeholder={draft.id && "Leave blank to keep current"} className="h-10 w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 text-sm text-zinc-100 outline-none focus:border-emerald-500/70" />
                </label>
              </div>
              <p className="text-[11px] leading-relaxed text-zinc-500">Credentials are encrypted before storage and are never displayed again. Leave password fields blank when editing to retain the saved credentials.</p>
              <div className="flex justify-end gap-2 border-t border-zinc-800 pt-4">
                <button type="button" onClick={() => setDraft(null)} disabled={busy !== null} className="h-9 rounded-md border border-zinc-700 px-3 text-sm text-zinc-300 hover:bg-zinc-900">Cancel</button>
                <button type="submit" disabled={busy !== null || !draft.siteId} className="h-9 rounded-md bg-emerald-500 px-4 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50">{busy ? "Saving…" : draft.id ? "Save changes" : "Add router"}</button>
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </section>
  );
}
