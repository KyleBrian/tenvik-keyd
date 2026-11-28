"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function OperatorOnboardingPage() {
  const router = useRouter();
  const [organisation, setOrganisation] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [emailWarning, setEmailWarning] = useState(false);
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setEmailWarning(false);
    try {
      const response = await fetch("/api/operator/onboarding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ organisation, phone }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error ?? "Could not finish setup.");
        return;
      }
      if (result.emailSent === false) {
        setEmailWarning(true);
        return;
      }
      router.replace(result.redirect ?? "/dashboard");
    } catch {
      setError("We could not reach the service. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function handleBack() {
    const previousUrl = document.referrer;
    if (previousUrl) {
      try {
        const previous = new URL(previousUrl);
        const canReturnToPreviousPage =
          previous.origin === window.location.origin &&
          previous.pathname !== "/login" &&
          previous.pathname !== "/operator/onboarding";
        if (canReturnToPreviousPage && window.history.length > 1) {
          router.back();
          return;
        }
      } catch {
        // Fall through to the stable public destination.
      }
    }
    router.push("/");
  }

  return (
    <main className="grid min-h-screen place-items-center bg-bone px-gutter py-section">
      <div className="w-full max-w-md rounded-2xl border border-hair bg-paper p-8 shadow-sm">
        <button
          type="button"
          onClick={handleBack}
          className="focus-ring text-sm font-medium text-ink-muted underline underline-offset-4 hover:text-ink"
        >
          Back
        </button>
        <p className="eyebrow mt-6">One last step</p>
        <h1 className="display mt-3 text-[32px] text-ink">Set up your ISP</h1>
        <p className="mt-2 text-[15px] text-ink-muted">
          We will create your tenant, administrator role, ledger and starter plans.
        </p>
        {error && (
          <p role="alert" className="mt-5 rounded-xl bg-copper-wash px-4 py-3 text-sm text-ink">
            {error}
          </p>
        )}
        {emailWarning && (
          <div role="status" className="mt-5 rounded-xl border border-copper/30 bg-copper-wash px-4 py-4 text-sm text-ink">
            <p>Your organisation is ready, but we could not send the welcome email. You can still continue to the operator console.</p>
            <button
              type="button"
              onClick={() => router.replace("/dashboard?welcome=1")}
              className="focus-ring mt-3 font-medium underline underline-offset-4"
            >
              Continue to the operator console
            </button>
          </div>
        )}
        {!emailWarning && (
          <form onSubmit={submit} className="mt-8 space-y-5">
            <label className="block">
              <span className="eyebrow block">Organisation</span>
              <input
                required
                value={organisation}
                onChange={(event) => setOrganisation(event.target.value)}
                className="mt-2.5 h-control w-full rounded-xl border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch focus:border-viridian"
                placeholder="Example Broadband Ltd"
              />
            </label>
            <label className="block">
              <span className="eyebrow block">Phone</span>
              <input
                required
                type="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                className="mt-2.5 h-control w-full rounded-xl border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch focus:border-viridian"
                placeholder="254712345009"
              />
              <span className="mt-2 block text-[13px] leading-relaxed text-ink-faint">
                Required. It is how M-Pesa payment confirmations reach you.
              </span>
            </label>
            <button
              disabled={saving}
              className="focus-ring w-full min-h-control rounded-xl bg-viridian px-4 text-sm font-medium text-white hover:bg-viridian-dark disabled:opacity-60 [@media(pointer:coarse)]:min-h-control-touch"
            >
              {saving ? "Setting up…" : "Enter the operator console"}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
