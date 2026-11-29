"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";

/**
 * Change the password.
 *
 * The current password is asked for, because somebody who finds an
 * unlocked browser must not be able to take the account over.
 *
 * Every session dies when it changes, including this one — so the page
 * sends the person back to the sign-in form afterwards.
 */
export function PasswordForm() {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    if (newPassword !== confirmPassword) {
      setError("Those two passwords do not match.");
      return;
    }

    setBusy(true);

    try {
      const response = await fetch("/api/account/password", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        message?: string;
      };

      if (!response.ok) {
        setError(data.message ?? "That password could not be changed.");
        setBusy(false);
        return;
      }

      setDone(true);
      setBusy(false);
      // The session is gone. Go to the sign-in form.
      setTimeout(() => {
        router.push("/login?reset=1");
        router.refresh();
      }, 1200);
    } catch {
      setError("We could not reach the server. Please try again.");
      setBusy(false);
    }
  }

  if (done) {
    return (
      <p className="rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-[13px] text-zinc-200">
        Password changed. Every session has been signed out — you are being
        taken to the sign-in page.
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="max-w-md space-y-4">
      <Field
        label="Current password"
        value={currentPassword}
        onChange={setCurrentPassword}
        autoComplete="current-password"
      />
      <Field
        label="New password"
        value={newPassword}
        onChange={setNewPassword}
        autoComplete="new-password"
        hint="At least eight characters."
      />
      <Field
        label="Confirm new password"
        value={confirmPassword}
        onChange={setConfirmPassword}
        autoComplete="new-password"
      />

      {error ? (
        <p className="rounded-panel border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-[13px] text-rose-300">
          {error}
        </p>
      ) : null}

      <Button type="submit" disabled={busy || newPassword.length < 8}>
        {busy ? "Changing…" : "Change password"}
      </Button>
    </form>
  );
}

function Field({
  label,
  value,
  onChange,
  autoComplete,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete?: string;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] text-zinc-500">{label}</span>
      <input
        type="password"
        value={value}
        autoComplete={autoComplete}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus-ring-console focus:border-emerald-500/60"
      />
      {hint ? (
        <span className="mt-1.5 block text-[12px] text-zinc-500">{hint}</span>
      ) : null}
    </label>
  );
}
