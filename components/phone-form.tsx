"use client";

import { useState, type FormEvent } from "react";

export function PhoneForm({
  next,
  nativeIntent,
}: {
  next: string | null;
  nativeIntent: string | null;
}) {
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      const response = await fetch("/api/auth/phone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        setError(payload?.message ?? "We could not save that number. Try again.");
        setBusy(false);
        return;
      }

      const bridge = new URL("/api/auth/bridge", window.location.origin);
      if (next) bridge.searchParams.set("next", next);
      if (nativeIntent) bridge.searchParams.set("native_intent", nativeIntent);
      window.location.assign(bridge.toString());
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-2">
        <label htmlFor="phone" className="text-sm font-medium text-site-ink">
          Phone number
        </label>
        <input
          id="phone"
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          required
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          placeholder="0712 345 678"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "phone-error" : "phone-help"}
          className="w-full rounded-lg border border-site-hair bg-site-ground px-3 py-2 text-base text-site-ink outline-none focus-visible:ring-2 focus-visible:ring-site-accent"
        />
        <p id="phone-help" className="text-sm text-site-muted">
          Payment confirmations are sent to this number.
        </p>
      </div>

      {error ? (
        <p id="phone-error" role="alert" className="text-sm text-site-copper">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={busy}
        className="w-full rounded-lg bg-site-accent px-4 py-2 font-medium text-site-ground transition-colors hover:bg-site-accentLight disabled:opacity-60"
      >
        {busy ? "Saving..." : "Continue"}
      </button>
    </form>
  );
}
