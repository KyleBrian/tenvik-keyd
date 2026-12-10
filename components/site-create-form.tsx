"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";

/**
 * Add a site without relying on a native form post.
 *
 * A native post to /api/sites works on paper, but in this app the
 * submission was being swallowed and the browser ended up on the
 * settings page instead of posting. Doing the request from the client
 * keeps the address where it is and reports the result in place.
 */
export function SiteCreateForm({ onCreated }: { onCreated?: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const code = String(data.get("code") ?? "")
      .trim()
      .toUpperCase();
    const region = String(data.get("region") ?? "").trim();
    const timezone = String(data.get("timezone") ?? "Africa/Nairobi").trim();

    setBusy(true);
    setMessage(null);
    setError(null);

    try {
      const response = await fetch("/api/sites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          code,
          region: region || null,
          timezone: timezone || "Africa/Nairobi",
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };

      if (!response.ok) {
        setError(payload.message ?? payload.error ?? "That could not be saved.");
        return;
      }

      setMessage("Saved.");
      form.reset();
      router.refresh();
      onCreated?.();
    } catch {
      setError("The platform could not be reached. Check the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block">
        <span className="text-xs text-zinc-500">Name</span>
        <input
          name="name"
          required
          placeholder="Westlands"
          className="mt-1 w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-200 focus-ring-console focus:border-emerald-500/50"
        />
      </label>

      <label className="block">
        <span className="text-xs text-zinc-500">Code</span>
        <input
          name="code"
          required
          placeholder="WDL"
          className="mt-1 w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm uppercase text-zinc-200 focus-ring-console focus:border-emerald-500/50"
        />
      </label>

      <label className="block">
        <span className="text-xs text-zinc-500">Region</span>
        <input
          name="region"
          placeholder="Nairobi"
          className="mt-1 w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-200 focus-ring-console focus:border-emerald-500/50"
        />
      </label>

      <label className="block">
        <span className="text-xs text-zinc-500">Timezone</span>
        <select
          name="timezone"
          defaultValue="Africa/Nairobi"
          className="mt-1 w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-200 focus-ring-console focus:border-emerald-500/50"
        >
          <option value="Africa/Nairobi">Africa/Nairobi</option>
          <option value="Africa/Kampala">Africa/Kampala</option>
          <option value="Africa/Dar_es_Salaam">Africa/Dar es Salaam</option>
          <option value="Africa/Kinshasa">Africa/Kinshasa</option>
          <option value="UTC">UTC</option>
        </select>
      </label>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Add site"}
        </Button>
        {message && <span className="text-xs text-emerald-400">{message}</span>}
        {error && <span className="text-xs text-rose-500">{error}</span>}
      </div>
    </form>
  );
}
