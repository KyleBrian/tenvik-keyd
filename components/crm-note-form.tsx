"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";

/**
 * The note form on the customer timeline.
 *
 * A note is a sentence somebody typed about a person, and it is the one
 * thing on this screen that only exists as text — everything else around it
 * was written by the platform. So it is a textarea with a real submit
 * button rather than a one-line input: a note about a customer is usually
 * longer than a sentence and usually has more than one fact in it.
 *
 * The form posts to the API and refreshes the server component, so the note
 * appears in the timeline in the order it was written, with the author and
 * the time, because it is a row in the same log as everything else.
 */
export function CrmNoteForm({ customerId }: { customerId: string }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = note.trim();
    if (!text) {
      setError("A note cannot be empty.");
      return;
    }

    setBusy(true);
    setMessage(null);
    setError(null);

    try {
      const response = await fetch("/api/customers/notes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ customerId, note: text }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(data.error ?? "The note was not saved.");
        return;
      }

      setNote("");
      setMessage(data.detail ?? "The note was recorded.");
      router.refresh();
    } catch {
      setError("Could not reach the platform.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-4">
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-zinc-500">
          Add a note
        </span>
        <textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          rows={3}
          maxLength={4000}
          placeholder="What did you agree, what did they report, what did you promise?"
          className="w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus-ring-console focus:border-emerald-500/60"
        />
      </label>

      <div className="mt-2 flex items-center gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Record the note"}
        </Button>

        {message ? (
          <span className="text-[12px] text-emerald-400">{message}</span>
        ) : null}
        {error ? <span className="text-[12px] text-rose-500">{error}</span> : null}
      </div>
    </form>
  );
}
