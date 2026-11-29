"use client";

import { useState } from "react";
import { Button, Input, Select } from "@/components/ui";

/**
 * Invite somebody into the organisation.
 *
 * The response carries the invitation link back, because the link is
 * the secret and a deployment with no mail provider configured still
 * needs to be able to invite somebody. When the mail went out, the link
 * is copied into whatever channel the administrator actually uses.
 *
 * The email address is WHERE THE LINK GOES. It is not what grants
 * access: the token is, and the person who accepts it is whoever is
 * signed in when they do.
 */
export function InviteForm({ slug }: { slug: string }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("viewer");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    acceptUrl: string;
    emailSent: boolean;
    email: string;
  } | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);

    try {
      const response = await fetch(`/api/organisations/${slug}/invites`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, role }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        acceptUrl?: string;
        emailSent?: boolean;
        email?: string;
        message?: string;
      };

      if (!response.ok || !data.acceptUrl) {
        setError(data.message ?? "We could not create that invitation.");
        setBusy(false);
        return;
      }

      setResult({
        acceptUrl: data.acceptUrl,
        emailSent: Boolean(data.emailSent),
        email: data.email ?? email,
      });
      setEmail("");
      setBusy(false);
    } catch {
      setError("We could not reach the server. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={submit}
        className="grid gap-4 sm:grid-cols-[1fr_auto_auto] sm:items-end"
      >
        <Input
          label="Email address"
          name="email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="colleague@example.co.ke"
          required
        />

        <Select
          label="Role"
          name="role"
          value={role}
          onChange={(event) => setRole(event.target.value)}
          options={[
            { value: "viewer", label: "Viewer" },
            { value: "technician", label: "Technician" },
            { value: "accountant", label: "Accountant" },
            { value: "manager", label: "Manager" },
            { value: "admin", label: "Administrator" },
          ]}
        />

        <Button type="submit" disabled={busy || email.trim().length < 3}>
          {busy ? "Inviting…" : "Send invitation"}
        </Button>
      </form>

      {error ? (
        <p className="rounded-panel border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-[13px] text-rose-300">
          {error}
        </p>
      ) : null}

      {result ? (
        <div className="rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-4 py-3.5">
          <p className="text-[13.5px] leading-relaxed text-zinc-200">
            Invitation created for {result.email}.{" "}
            {result.emailSent
              ? "We emailed it."
              : "The email could not be sent, so copy the link below."}
          </p>
          <div className="mt-2.5 flex items-center gap-2">
            <input
              readOnly
              value={result.acceptUrl}
              aria-label="The invitation link"
              className="min-w-0 flex-1 rounded-panel border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-[12px] text-zinc-300"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                void navigator.clipboard?.writeText(result.acceptUrl);
              }}
            >
              Copy
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
