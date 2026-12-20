"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input } from "@/components/ui";

export function WorkspaceNameForm({ slug, initialName, canEdit }: {
  slug: string;
  initialName: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch("/api/organisations/" + encodeURIComponent(slug), {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = (await response.json().catch(() => ({}))) as { message?: string; name?: string };
      if (!response.ok || !data.name) {
        setError(data.message ?? "The workspace name could not be updated.");
        setBusy(false);
        return;
      }
      setName(data.name);
      setMessage("Workspace name updated.");
      setBusy(false);
      router.refresh();
    } catch {
      setError("We could not reach the server. Please try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="max-w-xl space-y-3">
      <fieldset disabled={!canEdit || busy}>
        <Input label="Workspace name" name="name" value={name} onChange={(event) => setName(event.target.value)} required />
      </fieldset>
      {error ? <p role="alert" className="text-[12.5px] text-rose-300">{error}</p> : null}
      {message ? <p role="status" className="text-[12.5px] text-emerald-400">{message}</p> : null}
      {canEdit ? <Button type="submit" disabled={busy || name.trim().length < 2 || name.trim() === initialName}>{busy ? "Saving…" : "Save workspace name"}</Button> : <p className="text-[12px] text-zinc-500">You can view this setting but cannot change it.</p>}
    </form>
  );
}
