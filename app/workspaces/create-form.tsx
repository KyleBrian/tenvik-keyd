"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Input } from "@/components/ui";

/**
 * Create a workspace.
 *
 * It posts to /api/organisations, which creates the tenant, the
 * membership, the administrator's staff row and the starter data in one
 * transaction. It does not take an email address or a password: those
 * belong to the person, and the person is already signed in.
 */
export function CreateWorkspaceForm({ phone, planCode, planVersion }: { phone: string | null; planCode: "starter" | "growth" | "scale"; planVersion: number }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [contactPhone, setContactPhone] = useState(phone ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      const response = await fetch("/api/organisations", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, phone: contactPhone || undefined, planCode, planVersion }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        slug?: string;
        message?: string;
      };

      if (!response.ok || !data.slug) {
        setError(data.message ?? "We could not create that workspace.");
        setBusy(false);
        return;
      }

      router.push(`/workspaces/${data.slug}`);
      router.refresh();
    } catch {
      setError("We could not reach the server. Please try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="max-w-md space-y-4">
      <Input
        label="Workspace name"
        name="name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Riverside Networks"
        required
        hint="This is the name your team sees. It can be changed later."
      />

      <Input
        label="Phone number"
        name="phone"
        type="tel"
        value={contactPhone}
        onChange={(event) => setContactPhone(event.target.value)}
        placeholder="+254 712 345 009"
        hint="Where M-Pesa payment confirmations reach you."
      />

      {error ? (
        <p className="rounded-panel border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-[13px] text-rose-300">
          {error}
        </p>
      ) : null}

      <Button type="submit" disabled={busy || name.trim().length < 2}>
        {busy ? "Creating…" : "Create workspace"}
      </Button>
    </form>
  );
}
