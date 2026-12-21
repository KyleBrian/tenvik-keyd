"use client";

import { useState, type FormEvent } from "react";

type PaymentSnapshot = {
  id: string;
  status: string;
  amountMinor: string;
  currency: string;
  checkoutRequestId: string | null;
  mpesaReceiptNumber: string | null;
  failureReason: string | null;
  createdAt: string;
  settledAt: string | null;
};

export function PlatformMpesaCheckout({
  slug,
  initialPhone,
  amountLabel,
  initialPayment,
}: {
  slug: string;
  initialPhone: string;
  amountLabel: string;
  initialPayment: PaymentSnapshot | null;
}) {
  const [phone, setPhone] = useState(initialPhone);
  const [payment, setPayment] = useState<PaymentSnapshot | null>(initialPayment);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function startPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/platform/billing/mpesa/initiate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug,
          phone,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "We could not start the M-Pesa payment.");
      }
      setPayment((current) => ({
        id: data.paymentId,
        status: data.status,
        amountMinor: current?.amountMinor ?? "0",
        currency: "KES",
        checkoutRequestId: data.checkoutRequestId ?? null,
        mpesaReceiptNumber: null,
        failureReason: null,
        createdAt: new Date().toISOString(),
        settledAt: null,
      }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We could not start the payment.");
    } finally {
      setBusy(false);
    }
  }

  async function refreshStatus() {
    if (!payment) return;
    setBusy(true);
    setError("");
    try {
      const query = new URLSearchParams({ slug, paymentId: payment.id });
      const response = await fetch(`/api/platform/billing/mpesa/status?${query.toString()}`, {
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "We could not check this payment.");
      }
      setPayment(data.payment);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We could not check this payment.");
    } finally {
      setBusy(false);
    }
  }

  const settled = payment?.status === "succeeded";
  const waiting = payment && ["initiated", "pending", "unknown"].includes(payment.status);

  return (
    <div className="rounded-2xl border border-site-hair bg-site-panel/60 p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-site-accent">Payment method</p>
          <h2 className="mt-2 text-[17px] font-semibold text-site-ink">M-Pesa</h2>
          <p className="mt-1 text-[12.5px] leading-6 text-site-muted">Pay Tenvik directly. This does not use your ISP&apos;s customer-collection Paybill.</p>
        </div>
        <p className="text-[18px] font-semibold tabular-nums text-site-ink">{amountLabel}</p>
      </div>

      {!settled ? (
        <form onSubmit={startPayment} className="mt-5 space-y-3">
          <label className="block">
            <span className="mb-1.5 block text-[11.5px] font-medium text-site-muted">M-Pesa phone number</span>
            <input
              type="tel"
              autoComplete="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="07XX XXX XXX"
              required
              disabled={busy || Boolean(waiting)}
              className="w-full rounded-xl border border-site-hair bg-site-ground px-3.5 py-3 text-[13px] text-site-ink outline-none transition placeholder:text-site-faint focus:border-site-accent"
            />
          </label>
          {!waiting ? (
            <button
              type="submit"
              disabled={busy || !phone.trim()}
              className="inline-flex items-center justify-center rounded-xl bg-site-accent px-5 py-3 text-[12.5px] font-semibold text-site-ground transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? "Starting payment…" : "Pay with M-Pesa"}
            </button>
          ) : (
            <button
              type="button"
              onClick={refreshStatus}
              disabled={busy}
              className="inline-flex items-center justify-center rounded-xl border border-site-hair px-5 py-3 text-[12.5px] font-semibold text-site-ink transition hover:border-site-accent/50 disabled:opacity-50"
            >
              {busy ? "Checking…" : "Check payment status"}
            </button>
          )}
        </form>
      ) : null}

      {payment ? (
        <div className="mt-4 rounded-xl border border-site-hair bg-site-ground/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11.5px] text-site-muted">Payment status</span>
            <span className={settled ? "text-[11.5px] font-semibold text-emerald-400" : "text-[11.5px] font-semibold text-site-ink"}>
              {payment.status.replace(/_/g, " ")}
            </span>
          </div>
          {payment.checkoutRequestId ? <p className="mt-2 break-all text-[10.5px] text-site-faint">Checkout: {payment.checkoutRequestId}</p> : null}
          {payment.mpesaReceiptNumber ? <p className="mt-2 text-[11.5px] text-site-ink">M-Pesa receipt: {payment.mpesaReceiptNumber}</p> : null}
          {payment.failureReason ? <p className="mt-2 text-[11.5px] leading-5 text-rose-400">{payment.failureReason}</p> : null}
          {settled ? <p className="mt-2 text-[12px] leading-5 text-emerald-400">Payment confirmed. Your Tenvik subscription is now active.</p> : null}
          {waiting ? <p className="mt-2 text-[11.5px] leading-5 text-site-muted">Approve the prompt on your phone, then check the status. Do not start another payment while this one is pending or being reconciled.</p> : null}
          {payment.status === "failed" ? <button type="button" onClick={() => setPayment(null)} className="mt-3 text-[11.5px] font-medium text-site-accent hover:underline">Try again</button> : null}
        </div>
      ) : null}

      {error ? <p role="alert" className="mt-3 text-[12px] leading-5 text-rose-400">{error}</p> : null}
    </div>
  );
}
