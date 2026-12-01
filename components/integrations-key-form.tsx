"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input, Select } from "@/components/ui";

/**
 * Create an API key.
 *
 * The token comes back once and only once — the database holds a SHA-256 of
 * it and nothing else. So the one thing this form has to get right is that
 * the operator can read it: it is shown in full, with a copy button, and it
 * says plainly that it cannot be fetched again.
 *
 * The scopes are checkboxes rather than a multi-select because the whole
 * list is four items long and a hidden one is a scope nobody granted on
 * purpose.
 */
export function IntegrationsKeyForm({
  scopes,
}: {
  scopes: readonly string[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([scopes[0] ?? ""]);
  const [copied, setCopied] = useState(false);

  function toggle(scope: string) {
    setChosen((current) =>
      current.includes(scope)
        ? current.filter((s) => s !== scope)
        : [...current, scope],
    );
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);

    if (chosen.length === 0) {
      setError("A key with no scope can do nothing. Pick at least one.");
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const response = await fetch("/api/integrations/api-keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: String(form.get("name") ?? ""),
          scopes: chosen,
          expiresInDays: Number(form.get("expiresInDays") ?? 0) || undefined,
        }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(data.error ?? "The key was not created.");
        return;
      }

      setToken(data.token);
      setCopied(false);
      router.refresh();
    } catch {
      setError("Could not reach the platform.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <Input
          label="What the key is for"
          name="name"
          required
          placeholder="Finance dashboard"
        />

        <Select
          label="Expires in"
          name="expiresInDays"
          defaultValue="0"
          options={[
            { value: "0", label: "Never" },
            { value: "30", label: "30 days" },
            { value: "90", label: "90 days" },
            { value: "365", label: "A year" },
          ]}
        />

        <fieldset className="sm:col-span-2">
          <legend className="mb-1.5 block text-[13px] text-zinc-500">
            What the key may do
          </legend>
          <div className="flex flex-wrap gap-3">
            {scopes.map((scope) => (
              <label
                key={scope}
                className="flex items-center gap-1.5 text-[12.5px] text-zinc-300"
              >
                <input
                  type="checkbox"
                  checked={chosen.includes(scope)}
                  onChange={() => toggle(scope)}
                  className="rounded border-zinc-700 bg-zinc-950 text-emerald-500"
                />
                {scope}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex items-center gap-3 sm:col-span-2">
          <Button type="submit" disabled={busy}>
            {busy ? "Creating…" : "Create the key"}
          </Button>
          {error ? (
            <span className="text-[12px] text-rose-500">{error}</span>
          ) : null}
        </div>
      </form>

      {token ? (
        <div className="mt-4 rounded-panel border border-emerald-500/30 bg-emerald-500/[0.06] px-4 py-3">
          <p className="text-[12.5px] text-emerald-300">
            This is the only time the key will be shown. The platform stores a
            hash of it, so it cannot be read back — a lost key is replaced,
            not recovered.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-[12.5px] text-zinc-100">
              {token}
            </code>
            <button
              type="button"
              onClick={copy}
              className="shrink-0 rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 text-[12px] font-medium text-zinc-200 hover:border-emerald-500/40 hover:text-emerald-400"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
