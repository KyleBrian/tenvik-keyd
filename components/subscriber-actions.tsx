"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input } from "@/components/ui";

/**
 * The actions on one subscriber's account.
 *
 * WHY THESE LIVE HERE
 * -------------------
 * Every one of them is a decision with a consequence the operator has to
 * see immediately: a line that came back on, a period that got longer, a
 * password that now only exists on this screen.
 *
 * So each action reports what actually happened, and says so plainly when
 * the network part failed — because "the account is on in the platform but
 * the router still has the old copy" is a thing the operator must know,
 * not something to smooth over.
 *
 * PAUSE AND RESUME
 * ----------------
 * A pause is the operator's decision and it survives a payment. A
 * suspension for non-payment is undone by the customer paying. The button
 * says which one it is doing.
 */
export function SubscriberActions({
  subscriptionId,
  status,
  suspendReason,
  isStaff,
  accountNumber,
  currentPeriodEnd,
}: {
  subscriptionId: string;
  status: string;
  suspendReason: string | null;
  isStaff: boolean;
  accountNumber: string;
  currentPeriodEnd: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<
    | { kind: "idle" }
    | { kind: "ok"; message: string }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  const [extendDays, setExtendDays] = useState("7");
  const [changeNumber, setChangeNumber] = useState(false);
  const [newAccountNumber, setNewAccountNumber] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [issuedPassword, setIssuedPassword] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function act(action: string, fields: Record<string, string> = {}) {
    setBusy(action);
    setOutcome({ kind: "idle" });

    const form = new FormData();
    form.set("action", action);
    for (const [key, value] of Object.entries(fields)) form.set(key, value);

    try {
      const response = await fetch(`/api/subscribers/${subscriptionId}`, {
        method: "POST",
        body: form,
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setOutcome({
          kind: "error",
          message: data.error ?? "That did not work.",
        });
        return;
      }

      if (data.password) {
        setIssuedPassword(data.password);
        setNewPassword("");
      }

      setOutcome({ kind: "ok", message: data.detail ?? "Done." });
      router.refresh();
    } catch {
      setOutcome({
        kind: "error",
        message: "The console could not reach the platform.",
      });
    } finally {
      setBusy(null);
    }
  }

  const isPaused = status === "suspended" && suspendReason === "operator_pause";
  const isSuspended = status === "suspended" && !isPaused;

  return (
    <div className="space-y-4">
      {/* The one-line verdict on what this account is doing. */}
      {outcome.kind !== "idle" ? (
        <p
          className={`rounded-panel border px-3 py-2 text-xs ${
            outcome.kind === "ok"
              ? "border-emerald-500/20 bg-emerald-500/5 text-emerald-400"
              : "border-rose-500/20 bg-rose-500/5 text-rose-400"
          }`}
        >
          {outcome.message}
        </p>
      ) : null}

      {issuedPassword ? (
        <div className="rounded-panel border border-amber-500/30 bg-amber-500/5 p-3">
          <p className="text-xs text-amber-400">
            This password is shown once. Write it down or send it to the
            subscriber now — there is no way to read it back.
          </p>
          <p className="mt-2 font-mono text-sm text-amber-200">
            {issuedPassword}
          </p>
          <button
            type="button"
            onClick={() => setIssuedPassword(null)}
            className="mt-2 text-[11px] text-amber-500/70 hover:text-amber-400"
          >
            I have written it down
          </button>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {isPaused ? (
          <>
            <Button
              variant="primary"
              disabled={busy !== null}
              onClick={() => act("resume")}
            >
              {busy === "resume" ? "Re-enabling…" : "Re-enable account"}
            </Button>
            <Button
              variant="secondary"
              disabled={busy !== null}
              onClick={() =>
                act("resume", { extendDays: extendDays })
              }
            >
              {busy === "resume"
                ? "Re-enabling…"
                : `Re-enable and extend ${extendDays} days`}
            </Button>
          </>
        ) : (
          <Button
            variant="secondary"
            disabled={busy !== null || status === "cancelled"}
            onClick={() => act("pause")}
          >
            {busy === "pause" ? "Pausing…" : "Pause account"}
          </Button>
        )}

        <Button
          variant="secondary"
          disabled={busy !== null || status === "cancelled"}
          onClick={() => act("refresh")}
        >
          {busy === "refresh" ? "Refreshing…" : "Refresh on network"}
        </Button>

        <Button
          variant="ghost"
          disabled={busy !== null}
          onClick={() => setShowPassword((v) => !v)}
        >
          {showPassword ? "Hide password tools" : "Set a new password"}
        </Button>

        <Button
          variant="ghost"
          disabled={busy !== null}
          onClick={() =>
            act("staff", { isStaff: isStaff ? "0" : "1" })
          }
        >
          {busy === "staff"
            ? "Saving…"
            : isStaff
              ? "Remove staff status"
              : "Mark as staff (not billed)"}
        </Button>
      </div>

      {/* Why a pause survives a payment, said where the button is. */}
      {isPaused ? (
        <p className="text-[11px] text-amber-500/80">
          This account is paused by you. A payment will not bring it back —
          only re-enabling it will.
        </p>
      ) : null}
      {isSuspended ? (
        <p className="text-[11px] text-amber-500/80">
          This account is suspended for non-payment
          {suspendReason ? ` (${suspendReason.replace(/_/g, " ")})` : ""}. It
          comes back on its own when the customer pays.
        </p>
      ) : null}

      {showPassword ? (
        <div className="rounded-panel border border-zinc-800 bg-zinc-900 p-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[14rem] flex-1">
              <Input
                label="New PPPoE password"
                name="newPassword"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="leave blank to generate one"
                hint="At least 8 characters. Written to FreeRADIUS and the routers."
              />
            </div>
            <Button
              variant="primary"
              disabled={busy !== null}
              onClick={() => act("password", { password: newPassword })}
            >
              {busy === "password" ? "Setting…" : "Set password"}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Extend the paid period. */}
      <div className="rounded-panel border border-zinc-800 bg-zinc-900 p-4">
        <p className="text-xs font-medium text-zinc-300">Extend the period</p>
        <p className="mt-1 text-[12px] text-zinc-500">
          Gives more paid days. The billing date stays where it is — the
          period stretches, it does not move.
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div className="w-32">
            <Input
              label="Days"
              name="extendDays"
              value={extendDays}
              onChange={(e) => setExtendDays(e.target.value)}
            />
          </div>
          <Button
            variant="secondary"
            disabled={busy !== null}
            onClick={() => act("extend", { days: extendDays })}
          >
            {busy === "extend" ? "Extending…" : "Extend"}
          </Button>
          <span className="pb-2 text-[12px] text-zinc-500">
            Currently paid to {currentPeriodEnd.slice(0, 10)}
          </span>
        </div>
      </div>

      {/* The account number: the number they pay with. */}
      <div className="rounded-panel border border-zinc-800 bg-zinc-900 p-4">
        <p className="text-xs font-medium text-zinc-300">Account number</p>
        <p className="mt-1 text-[12px] text-zinc-500">
          The reference they type into the paybill. Changing it means telling
          them. The PPPoE username is not affected.
        </p>
        {changeNumber ? (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div className="min-w-[12rem] flex-1">
              <Input
                label="New account number"
                name="newAccountNumber"
                value={newAccountNumber}
                onChange={(e) => setNewAccountNumber(e.target.value)}
                placeholder="Fmax1230"
              />
            </div>
            <Button
              variant="primary"
              disabled={busy !== null}
              onClick={() =>
                act("account-number", { accountNumber: newAccountNumber })
              }
            >
              {busy === "account-number" ? "Saving…" : "Change it"}
            </Button>
            <Button variant="ghost" onClick={() => setChangeNumber(false)}>
              Cancel
            </Button>
          </div>
        ) : (
          <div className="mt-3">
            <Button variant="ghost" onClick={() => setChangeNumber(true)}>
              Change the account number…
            </Button>
          </div>
        )}
      </div>

      {/* Remove. Behind a confirmation, because it ends the service. */}
      <div className="rounded-panel border border-zinc-800 bg-zinc-900 p-4">
        <p className="text-xs font-medium text-zinc-300">Remove this account</p>
        <p className="mt-1 text-[12px] text-zinc-500">
          The credentials go and the subscription is cancelled. The customer,
          their invoices and their payment history are kept.
        </p>
        {confirmDelete ? (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button
              variant="danger"
              disabled={busy !== null}
              onClick={() => act("delete")}
            >
              {busy === "delete" ? "Removing…" : `Yes, remove ${accountNumber}`}
            </Button>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Keep it
            </Button>
          </div>
        ) : (
          <div className="mt-3">
            <Button
              variant="ghost"
              disabled={busy !== null}
              onClick={() => setConfirmDelete(true)}
            >
              Remove account…
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
