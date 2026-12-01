"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input } from "@/components/ui";

/**
 * Add a webhook endpoint.
 *
 * The signing secret comes back once and only once — it is stored
 * encrypted for delivery and hashed for identification, so it cannot be
 * read back. The form says so, in the same words the key form uses,
 * because the operator who does not know that will assume there is a
 * "show me the secret" button and waste an afternoon looking for it.
 *
 * The event list is the platform's own, and it is short: every event on it
 * has a call site that emits it. A subscription to an event nothing emits
 * is a subscription that silently never fires, which is worse than an
 * absent one — absent is a question, silent is a bug report.
 */
export function IntegrationsWebhookForm({
  events,
}: {
  events: readonly string[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([events[0] ?? ""]);
  const [copied, setCopied] = useState(false);

  function toggle(event: string) {
    setChosen((current) =>
      current.includes(event)
        ? current.filter((e) => e !== event)
        : [...current, event],
    );
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);

    if (chosen.length === 0) {
      setError("Pick at least one event for the endpoint to receive.");
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const response = await fetch("/api/integrations/webhooks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          url: String(form.get("url") ?? ""),
          events: chosen,
        }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(data.error ?? "The endpoint was not added.");
        return;
      }

      setSecret(data.secret);
      setCopied(false);
      router.refresh();
    } catch {
      setError("Could not reach the platform.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div>
      <form onSubmit={submit} className="grid gap-3">
        <Input
          label="Where the events go"
          name="url"
          type="url"
          required
          placeholder="https://hooks.example.co.ke/tenvik"
          hint="https only. http is accepted for localhost, because a webhook carries invoice and payment data."
        />

        <fieldset>
          <legend className="mb-1.5 block text-[13px] text-zinc-500">
            What the endpoint wants
          </legend>
          <div className="flex flex-wrap gap-3">
            {events.map((event) => (
              <label
                key={event}
                className="flex items-center gap-1.5 text-[12.5px] text-zinc-300"
              >
                <input
                  type="checkbox"
                  checked={chosen.includes(event)}
                  onChange={() => toggle(event)}
                  className="rounded border-zinc-700 bg-zinc-950 text-emerald-500"
                />
                {event}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex items-center gap-3">
          <Button type="submit" disabled={busy}>
            {busy ? "Adding…" : "Add the endpoint"}
          </Button>
          {error ? <span className="text-[12px] text-rose-500">{error}</span> : null}
        </div>
      </form>

      {secret ? (
        <div className="mt-4 rounded-panel border border-emerald-500/30 bg-emerald-500/[0.06] px-4 py-3">
          <p className="text-[12.5px] text-emerald-300">
            This signing secret is shown once. It cannot be read back — a lost
            secret is replaced, not recovered.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-[12.5px] text-zinc-100">
              {secret}
            </code>
            <button
              type="button"
              onClick={copy}
              className="shrink-0 rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 text-[12px] font-medium text-zinc-200 hover:border-emerald-500/40 hover:text-emerald-400"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="mt-2 text-[12px] leading-relaxed text-zinc-500">
            The receiver verifies each request with the header{" "}
            <span className="font-mono text-zinc-400">X-Tenvik-Signature</span>{" "}
            carrying <span className="font-mono text-zinc-400">t=&lt;unix&gt;,v1=&lt;hex hmac&gt;</span>,
            over the string{" "}
            <span className="font-mono text-zinc-400">&quot;&lt;timestamp&gt;.&lt;raw body&gt;&quot;</span>.
          </p>
        </div>
      ) : null}
    </div>
  );
}
