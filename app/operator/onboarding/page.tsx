"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function OperatorOnboardingPage() {
  const router = useRouter();
  const [organisation, setOrganisation] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setError("");
    const response = await fetch("/api/operator/onboarding", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ organisation, phone }) });
    const result = await response.json();
    if (!response.ok) { setError(result.error ?? "Could not finish setup."); setSaving(false); return; }
    router.replace(result.redirect ?? "/dashboard");
  }
  return <main className="grid min-h-screen place-items-center bg-bone px-gutter py-section"><div className="w-full max-w-md rounded-2xl border border-hair bg-paper p-8 shadow-sm"><p className="eyebrow">One last step</p><h1 className="display mt-3 text-[32px] text-ink">Set up your ISP</h1><p className="mt-2 text-[15px] text-ink-muted">We will create your tenant, administrator role, ledger and starter plans.</p>{error && <p className="mt-5 rounded-xl bg-copper-wash px-4 py-3 text-sm text-ink">{error}</p>}<form onSubmit={submit} className="mt-8 space-y-5"><label className="block"><span className="eyebrow block">Organisation</span><input required value={organisation} onChange={(event) => setOrganisation(event.target.value)} className="mt-2.5 h-control w-full rounded-xl border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch focus:border-viridian" placeholder="Example Broadband Ltd" /></label><label className="block"><span className="eyebrow block">Phone</span><input required type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} className="mt-2.5 h-control w-full rounded-xl border border-hair bg-paper px-4 text-[15px] text-ink focus-ring [@media(pointer:coarse)]:h-control-touch focus:border-viridian" placeholder="254712345009" /><span className="mt-2 block text-[13px] leading-relaxed text-ink-faint">Required. It is how M-Pesa payment confirmations reach you.</span></label><button disabled={saving} className="focus-ring w-full min-h-control rounded-xl bg-viridian px-4 text-sm font-medium text-white hover:bg-viridian-dark disabled:opacity-60 [@media(pointer:coarse)]:min-h-control-touch">{saving ? "Setting up…" : "Enter the operator console"}</button></form></div></main>;
}
