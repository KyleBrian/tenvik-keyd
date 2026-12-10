"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, Input, Select } from "@/components/ui";
import {
  CheckCircleIcon,
  PhoneRequestIcon,
  RecordPaymentIcon,
  WarningIcon,
} from "@/components/icons";

/**
 * Take a payment.
 *
 * Two ways in, because an ISP takes money two ways. A customer standing at
 * the counter with cash is a payment that already happened — the operator
 * records it. A customer on the phone is a payment that has not happened
 * yet — the operator asks M-Pesa to prompt them.
 *
 * Both write the same kind of record, so the payment history, the ledger
 * and the invoice balances do not care which one was used.
 */

export interface CollectCustomer {
  subscriptionId: string;
  customerName: string;
  accountNumber: string;
  planName: string;
  /** Price of the plan in minor units (cents). */
  amountMinor: string;
  phone: string | null;
}

type Mode = "record" | "request";

function shillingsFromMinor(minor: bigint): string {
  const whole = minor / 100n;
  const cents = minor % 100n;
  return cents === 0n
    ? whole.toString()
    : `${whole}.${cents.toString().padStart(2, "0")}`;
}

/** Shillings typed by a person, to minor units. Refuses fractions of a cent. */
function minorFromShillings(value: string): bigint | null {
  const trimmed = value.trim().replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [whole, fraction = ""] = trimmed.split(".");
  const cents = BigInt(`${whole}${fraction.padEnd(2, "0")}`);
  return cents > 0n ? cents : null;
}

export function CollectPayment({
  customers,
  initialMode,
  mpesaReady,
}: {
  customers: CollectCustomer[];
  initialMode: Mode;
  mpesaReady: boolean;
}) {
  const router = useRouter();

  const [mode, setMode] = useState<Mode>(initialMode);
  const [selectedId, setSelectedId] = useState(customers[0]?.subscriptionId ?? "");
  const selected = useMemo(
    () => customers.find((c) => c.subscriptionId === selectedId) ?? null,
    [customers, selectedId],
  );

  const [amount, setAmount] = useState(() =>
    selected ? shillingsFromMinor(BigInt(selected.amountMinor)) : "",
  );
  const [method, setMethod] = useState<"cash" | "mpesa" | "bank">("cash");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{
    tone: "good" | "warn";
    title: string;
    detail: string;
  } | null>(null);

  function pickCustomer(nextId: string) {
    setSelectedId(nextId);
    setDone(null);
    setError(null);
    const next = customers.find((c) => c.subscriptionId === nextId);
    if (next) setAmount(shillingsFromMinor(BigInt(next.amountMinor)));
  }

  function switchMode(next: Mode) {
    setMode(next);
    setDone(null);
    setError(null);
  }

  async function submitRecord() {
    if (!selected) return;
    const amountMinor = minorFromShillings(amount);
    if (amountMinor === null) {
      setError("Type the amount in shillings, like 1200 or 1200.50.");
      return;
    }
    if (method === "mpesa" && reference.trim().length === 0) {
      setError("For an M-Pesa receipt, type the code from the customer's message.");
      return;
    }

    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const response = await fetch("/api/payments/manual", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          subscriptionId: selected.subscriptionId,
          amountMinor: amountMinor.toString(),
          method,
          ...(reference.trim() ? { reference: reference.trim() } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        payment?: { amount: string; method: string };
      };
      if (!response.ok || !payload.ok) {
        setError(payload.error ?? "The payment could not be recorded.");
        return;
      }
      setDone({
        tone: "good",
        title: `Recorded ${payload.payment?.amount ?? amount} for ${selected.customerName}.`,
        detail:
          "The receipt is on the payment history, and the bills it covers are being settled now.",
      });
      setReference("");
      setNote("");
      router.refresh();
    } catch {
      setError("The platform could not be reached. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submitRequest() {
    if (!selected) return;
    if (!selected.phone) {
      setError("This customer has no phone number. Add one on their record first.");
      return;
    }
    const amountMinor = minorFromShillings(amount);
    if (amountMinor === null) {
      setError("Type the amount in shillings, like 1200 or 1200.50.");
      return;
    }
    if (!mpesaReady) {
      setError(
        "M-Pesa is not set up for this organisation yet. Add the paybill and the passkey in Settings, then try again.",
      );
      return;
    }

    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const form = new FormData();
      form.set("subscriptionId", selected.subscriptionId);
      form.set("amountMinor", amountMinor.toString());

      const response = await fetch("/api/payments/stk/initiate", {
        method: "POST",
        body: form,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: string;
        error?: string;
        message?: string;
      };

      if (!response.ok) {
        setError(payload.error ?? "M-Pesa did not accept the request.");
        return;
      }

      if (payload.status === "success") {
        setDone({
          tone: "good",
          title: `${selected.customerName} has paid.`,
          detail: "M-Pesa confirmed the payment before this screen answered.",
        });
      } else if (payload.status === "unknown") {
        setDone({
          tone: "warn",
          title: "We could not confirm the request.",
          detail:
            payload.message ??
            "Check the customer's phone, then look at the payment history before you send another request.",
        });
      } else {
        setDone({
          tone: "good",
          title: `Request sent to ${selected.phone}.`,
          detail:
            "Ask the customer to enter their M-Pesa PIN. The payment shows here once M-Pesa answers.",
        });
      }
      router.refresh();
    } catch {
      setError("The platform could not be reached. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (customers.length === 0) {
    return (
      <Card title="Nothing to collect yet" description="A payment needs a customer with a plan.">
        <p className="text-sm text-zinc-400">
          Add a subscriber first. Once they have a package, their bill shows up
          here and you can record a payment or ask them for one.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-2">
        <ModeTab
          active={mode === "record"}
          onClick={() => switchMode("record")}
          icon={<RecordPaymentIcon className="h-[18px] w-[18px]" />}
          title="Record a payment"
          detail="Cash, bank, or an M-Pesa code already received"
          tone="amber"
        />
        <ModeTab
          active={mode === "request"}
          onClick={() => switchMode("request")}
          icon={<PhoneRequestIcon className="h-[18px] w-[18px]" />}
          title="Send an M-Pesa request"
          detail="A prompt on the customer's phone"
          tone="emerald"
        />
      </div>

      <Card
        title={mode === "record" ? "Record a payment" : "Ask M-Pesa for the money"}
        description={
          mode === "record"
            ? "Writes the receipt and settles the customer's bills."
            : "Sends a payment prompt. The money lands when the customer enters their PIN."
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="Customer"
            name="subscriptionId"
            value={selectedId}
            onChange={(event) => pickCustomer(event.target.value)}
            options={customers.map((c) => ({
              value: c.subscriptionId,
              label: `${c.customerName} · ${c.accountNumber} · ${c.planName}`,
            }))}
          />
          <Input
            label="Amount (KES)"
            name="amount"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            hint={
              selected
                ? `The plan is ${selected.planName}. Change the amount for a part payment.`
                : undefined
            }
          />
        </div>

        {mode === "record" ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Select
              label="How the money arrived"
              name="method"
              value={method}
              onChange={(event) =>
                setMethod(event.target.value as "cash" | "mpesa" | "bank")
              }
              options={[
                { value: "cash", label: "Cash at the counter" },
                { value: "mpesa", label: "M-Pesa receipt" },
                { value: "bank", label: "Bank transfer" },
              ]}
            />
            <Input
              label={
                method === "mpesa"
                  ? "M-Pesa code"
                  : method === "bank"
                    ? "Bank reference"
                    : "Reference (optional)"
              }
              name="reference"
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              required={method === "mpesa"}
              hint={
                method === "mpesa"
                  ? "The code in the customer's M-Pesa message, like SFH4XK9T2L."
                  : "Anything you will use to find this payment again."
              }
            />
            <label className="block sm:col-span-2">
              <span className="mb-1.5 block text-[13px] text-zinc-500">
                Note (optional)
              </span>
              <textarea
                name="note"
                rows={2}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Paid at the counter by the customer's brother."
                className="w-full resize-y rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus-ring-console focus:border-emerald-500/60"
              />
            </label>
          </div>
        ) : (
          <div className="mt-3 rounded-panel border border-zinc-800 bg-zinc-950/60 px-3 py-2.5">
            <p className="text-[12px] text-zinc-500">
              The prompt goes to the phone on the customer&apos;s record.
            </p>
            <p className="mt-1 font-mono text-sm text-zinc-200">
              {selected?.phone ?? "No phone number on this customer"}
            </p>
            {!mpesaReady && (
              <p className="mt-2 flex items-start gap-1.5 text-[12px] text-amber-400">
                <WarningIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                M-Pesa is not configured for this organisation yet. Add it in
                Settings first.
              </p>
            )}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button
            onClick={mode === "record" ? submitRecord : submitRequest}
            disabled={busy || !selected}
          >
            {busy
              ? mode === "record"
                ? "Recording…"
                : "Sending…"
              : mode === "record"
                ? "Record the payment"
                : "Send the request"}
          </Button>
          <span className="text-[12px] text-zinc-500">
                          {mode === "record"
                ? "This does not call M-Pesa. It records money you already have."
                : "The customer must enter their M-Pesa PIN to complete it."}
          </span>
        </div>

        {error && (
          <p className="mt-3 flex items-start gap-2 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-300">
            <WarningIcon className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </p>
        )}

        {done && (
          <div
            className={`mt-3 flex items-start gap-2 rounded-panel border px-3 py-2.5 ${
              done.tone === "good"
                ? "border-emerald-500/30 bg-emerald-500/10"
                : "border-amber-500/30 bg-amber-500/10"
            }`}
          >
            <CheckCircleIcon
              className={`mt-0.5 h-4 w-4 shrink-0 ${
                done.tone === "good" ? "text-emerald-400" : "text-amber-400"
              }`}
            />
            <div>
              <p
                className={`text-[13px] font-medium ${
                  done.tone === "good" ? "text-emerald-300" : "text-amber-300"
                }`}
              >
                {done.title}
              </p>
              <p className="mt-0.5 text-[12px] text-zinc-400">{done.detail}</p>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

function ModeTab({
  active,
  onClick,
  icon,
  title,
  detail,
  tone,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  detail: string;
  tone: "emerald" | "amber";
}) {
  const toneClasses =
    tone === "emerald"
      ? "text-emerald-300 ring-emerald-500/30 bg-emerald-500/10"
      : "text-amber-300 ring-amber-500/30 bg-amber-500/10";

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`group flex items-start gap-3 rounded-panel border px-3.5 py-3 text-left transition-colors ${
        active
          ? "border-zinc-700 bg-zinc-900"
          : "border-zinc-800 bg-zinc-950/40 hover:border-zinc-700 hover:bg-zinc-900/60"
      }`}
    >
      <span
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ring-1 transition-colors ${toneClasses} ${
          active ? "" : "opacity-70 group-hover:opacity-100"
        }`}
      >
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-zinc-100">{title}</span>
        <span className="mt-0.5 block text-[11.5px] leading-snug text-zinc-500">
          {detail}
        </span>
      </span>
    </button>
  );
}
