"use client";

import { useState, type FormEvent } from "react";

export function PhoneForm() {
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const response = await fetch("/api/auth/phone", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone }),
    });

    if (response.ok) {
      window.location.assign("/api/auth/bridge");
      return;
    }

    const payload = await response.json().catch(() => null);
    setError(payload?.message ?? "We could not save that number. Try again.");
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-2">
        <label htmlFor="phone" className="text-sm font-medium text-foreground">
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
          className="w-full rounded-md border bg-background px-3 py-2 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <p id="phone-help" className="text-sm text-muted-foreground">
          Payment confirmations are sent to this number.
        </p>
      </div>

      {error ? (
        <p id="phone-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={busy}
        className="w-full rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground disabled:opacity-60"
      >
        {busy ? "Saving..." : "Continue"}
      </button>
    </form>
  );
}
