"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Site = {
  id: string;
  name: string;
  code: string;
  region: string | null;
  address: string | null;
  timezone: string;
  routers: Array<{
    id: string;
    name: string;
    ipAddress: string | null;
    nasName: string;
    healthStatus: string | null;
  }>;
};

export function SiteManagementTable({ sites }: { sites: Site[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(site: Site, form: HTMLFormElement) {
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const region = String(data.get("region") ?? "").trim();
    const address = String(data.get("address") ?? "").trim();
    const timezone = String(data.get("timezone") ?? "").trim();

    if (!name) {
      setError("A site name is required.");
      return;
    }

    setBusy(site.id);
    setError(null);
    try {
      const response = await fetch(`/api/sites/${site.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, region, address, timezone }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
      };
      if (!response.ok) throw new Error(payload.message ?? payload.error ?? "Could not update site.");
      setEditing(null);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update site.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(site: Site) {
    if (!window.confirm(`Delete "${site.name}"? Its routers and subscriptions will remain, but will no longer be assigned to this site.`)) return;

    setBusy(site.id);
    setError(null);
    try {
      const response = await fetch(`/api/sites/${site.id}`, { method: "DELETE" });
      const payload = (await response.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
      };
      if (!response.ok) throw new Error(payload.message ?? payload.error ?? "Could not delete site.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete site.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-zinc-800">
      {error ? (
        <p role="alert" className="border-b border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
          {error}
        </p>
      ) : null}
      <table className="w-full text-left text-sm">
        <thead className="border-b border-zinc-800 bg-zinc-900/70 text-xs font-medium uppercase tracking-wide text-zinc-400">
          <tr>
            <th className="px-4 py-3">Site</th>
            <th className="px-4 py-3">Associated routers</th>
            <th className="px-4 py-3">Region</th>
            <th className="px-4 py-3 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800/80">
          {sites.map((site) => (
            <tr key={site.id} className="align-top">
              <td className="min-w-48 px-4 py-3">
                {editing === site.id ? (
                  <form
                    id={`edit-site-${site.id}`}
                    className="space-y-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void save(site, event.currentTarget);
                    }}
                  >
                    <input
                      name="name"
                      defaultValue={site.name}
                      aria-label="Site name"
                      required
                      className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-2 text-sm text-zinc-100"
                    />
                    <input
                      name="region"
                      defaultValue={site.region ?? ""}
                      aria-label="Region"
                      placeholder="Region"
                      className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-2 text-sm text-zinc-100"
                    />
                    <input
                      name="address"
                      defaultValue={site.address ?? ""}
                      aria-label="Address"
                      placeholder="Address"
                      className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-2 text-sm text-zinc-100"
                    />
                    <input
                      name="timezone"
                      defaultValue={site.timezone}
                      aria-label="Timezone"
                      placeholder="Timezone"
                      className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-2 text-sm text-zinc-100"
                    />
                  </form>
                ) : (
                  <>
                    <div className="font-medium text-zinc-100">{site.name}</div>
                    <div className="mt-1 font-mono text-xs text-zinc-500">{site.code}</div>
                  </>
                )}
              </td>
              <td className="min-w-64 px-4 py-3">
                {site.routers.length === 0 ? (
                  <span className="text-zinc-500">No routers assigned</span>
                ) : (
                  <ul className="space-y-1.5">
                    {site.routers.map((router) => (
                      <li key={router.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-zinc-200">{router.name}</span>
                        <span className="font-mono text-xs text-zinc-500">
                          {router.ipAddress ?? router.nasName}
                        </span>
                        <span className="text-xs text-zinc-500">
                          · {router.healthStatus ?? "unknown"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </td>
              <td className="px-4 py-3 text-zinc-400">
                {editing === site.id ? (
                  <span className="text-xs text-zinc-500">Edit region in the site fields</span>
                ) : site.region ?? "—"}
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-right">
                {editing === site.id ? (
                  <div className="inline-flex items-center gap-2">
                    <button
                      type="submit"
                      form={`edit-site-${site.id}`}
                      disabled={busy === site.id}
                      className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                    >
                      {busy === site.id ? "Saving…" : "Save"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditing(null)}
                      disabled={busy === site.id}
                      className="px-2 py-1.5 text-xs text-zinc-400 hover:text-zinc-100"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setEditing(site.id)}
                      disabled={busy === site.id}
                      className="text-xs font-medium text-zinc-300 hover:text-white disabled:opacity-50"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void remove(site)}
                      disabled={busy === site.id}
                      className="text-xs font-medium text-rose-400 hover:text-rose-300 disabled:opacity-50"
                    >
                      {busy === site.id ? "Working…" : "Delete"}
                    </button>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
