"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input } from "@/components/ui";

type Delivery = {
  id: string;
  event: string;
  status: string;
  attempts: number;
  responseCode: number | null;
  error: string | null;
  createdAt: string;
};

type Endpoint = {
  id: string;
  url: string;
  events: string[];
  isActive: boolean;
  createdAt: string;
  signed: boolean;
  deliveries: Delivery[];
};

export function SettingsWebhooks({ events }: { events: readonly string[] }) {
  const router = useRouter();
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [chosen, setChosen] = useState<string[]>(events[0] ? [events[0]] : []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function refresh() {
    const response = await fetch("/api/settings/webhooks", { cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error ?? "Could not load webhook settings.");
    setEndpoints(data.data ?? []);
  }

  useEffect(() => {
    let active = true;
    fetch("/api/settings/webhooks", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error ?? "Could not load webhook settings.");
        if (active) setEndpoints(data.data ?? []);
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Could not load webhook settings.");
      });
    return () => { active = false; };
  }, []);

  function toggle(event: string) {
    setChosen((current) => current.includes(event)
      ? current.filter((item) => item !== event)
      : [...current, event]);
  }

  async function add(submission: React.FormEvent<HTMLFormElement>) {
    submission.preventDefault();
    const formElement = submission.currentTarget;
    const form = new FormData(formElement);
    if (chosen.length === 0) {
      setError("Choose at least one event.");
      return;
    }
    setBusy(true);
    setError(null);
    setSecret(null);
    try {
      const response = await fetch("/api/settings/webhooks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: String(form.get("url") ?? ""), events: chosen }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "The endpoint was not added.");
      setSecret(data.secret);
      setCopied(false);
      formElement.reset();
      await refresh();
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add the endpoint.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/settings/webhooks?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Could not disable the endpoint.");
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not disable the endpoint.");
    } finally {
      setBusy(false);
    }
  }

  async function redeliver(id: string) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/integrations/webhooks/deliveries/${encodeURIComponent(id)}`, { method: "POST" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Redelivery failed.");
      if (!data.ok) throw new Error(data.detail ?? "The receiver did not accept the delivery.");
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Redelivery failed.");
    } finally {
      setBusy(false);
    }
  }

  async function copySecret() {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
    } catch {
      setError("Clipboard access was blocked. Copy the secret manually before leaving this page.");
    }
  }

  return (
    <div className="space-y-5">
      <div className="max-w-3xl">
        <p className="mb-3 text-sm leading-relaxed text-zinc-400">
          Send verified event notifications to systems you control. Destinations must use HTTPS and resolve only to public IP addresses. Every delivery is signed with HMAC-SHA256; unsigned delivery is never used.
        </p>
        <form onSubmit={add} className="grid gap-3">
          <Input label="Destination URL" name="url" type="url" required placeholder="https://hooks.example.com/tenvik" hint="Use an HTTPS endpoint you control. Private, loopback and reserved network addresses are rejected." />
          <fieldset>
            <legend className="mb-2 text-[13px] text-zinc-500">Events to send</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {events.map((eventName) => (
                <label key={eventName} className="flex items-center gap-2 text-[12.5px] text-zinc-300">
                  <input type="checkbox" checked={chosen.includes(eventName)} onChange={() => toggle(eventName)} />
                  {eventName}
                </label>
              ))}
            </div>
          </fieldset>
          <div><Button type="submit" disabled={busy}>{busy ? "Saving…" : "Add webhook"}</Button></div>
        </form>
      </div>

      {secret ? (
        <div className="border-y border-emerald-500/30 py-3">
          <p className="text-sm text-emerald-300">Signing secret — shown once. Save it in your receiver&apos;s secret store now.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="break-all rounded bg-zinc-950 px-3 py-2 text-xs text-zinc-100">{secret}</code>
            <Button type="button" onClick={copySecret}>{copied ? "Copied" : "Copy secret"}</Button>
          </div>
          <p className="mt-2 text-xs text-zinc-500">Verify X-Tenvik-Signature against the exact raw request body and reject timestamps outside a five-minute window. A delivery ID is provided for receiver-side idempotency.</p>
        </div>
      ) : null}

      {error ? <p role="alert" className="text-sm text-rose-400">{error}</p> : null}

      <div>
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <h3 className="text-sm font-medium text-zinc-200">Configured destinations</h3>
          <span className="text-xs tabular-nums text-zinc-500">{endpoints.filter((item) => item.isActive).length} active</span>
        </div>
        {endpoints.length === 0 ? (
          <p className="border-y border-zinc-800 py-4 text-sm text-zinc-500">No webhook destinations configured.</p>
        ) : (
          <div className="divide-y divide-zinc-800">
            {endpoints.map((endpoint) => (
              <section key={endpoint.id} className="py-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-all font-mono text-xs text-zinc-200">{endpoint.url}</p>
                    <p className="mt-1 text-xs text-zinc-500">{endpoint.events.join(" · ")}</p>
                    <p className="mt-1 text-xs text-zinc-500">{endpoint.signed ? "HMAC-SHA256 signing enabled" : "Legacy endpoint — unsigned delivery blocked"} · {endpoint.isActive ? "Active" : "Disabled"}</p>
                  </div>
                  {endpoint.isActive ? <button type="button" disabled={busy} onClick={() => remove(endpoint.id)} className="text-xs text-rose-400 hover:text-rose-300 disabled:opacity-50">Disable</button> : null}
                </div>
                {endpoint.deliveries.length > 0 ? (
                  <div className="mt-3 space-y-2">
                    {endpoint.deliveries.map((delivery) => (
                      <div key={delivery.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <span className="text-zinc-300">{delivery.event}</span>
                          <span className="ml-2 text-zinc-500">{delivery.status} · {delivery.attempts} attempts · {delivery.responseCode ?? "no response"}</span>
                          {delivery.error ? <p className="mt-0.5 max-w-2xl text-rose-400">{delivery.error}</p> : null}
                        </div>
                        {delivery.status === "failed" && endpoint.isActive ? <button type="button" disabled={busy} onClick={() => redeliver(delivery.id)} className="text-zinc-300 underline underline-offset-2 hover:text-emerald-400 disabled:opacity-50">Retry</button> : null}
                      </div>
                    ))}
                  </div>
                ) : <p className="mt-2 text-xs text-zinc-600">No delivery attempts recorded.</p>}
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
