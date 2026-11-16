"use client";

/**
 * The actions on one access account.
 *
 * Every action is a POST that names the account and the thing to do, and
 * every one of them reports back what actually happened. The message is
 * shown next to the buttons rather than in a corner of the screen, because
 * the operator is looking at the row, not at a toast.
 *
 * The password is shown once, in the row, when it is set or reset, and
 * when it is revealed. It is never put in the URL and never written
 * anywhere but the DOM of the page the operator is looking at.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";

export interface AccessAccountActionsProps {
  accountId: string;
  username: string;
  /** The account's state, so the button says the opposite of what it does. */
  status: string;
  /** Is there a password stored? */
  hasPassword: boolean;
  /** May this operator read a password back? */
  canReveal: boolean;
}

export function AccessAccountActions({
  accountId,
  username,
  status,
  hasPassword,
  canReveal,
}: AccessAccountActionsProps) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: string; text: string } | null>(null);
  const [password, setPassword] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [typed, setTyped] = useState("");

  async function act(action: string, body: Record<string, string> = {}) {
    setBusy(action);
    setMessage(null);
    setPassword(null);

    try {
      const form = new FormData();
      form.set("action", action);
      for (const [key, value] of Object.entries(body)) form.set(key, value);

      const response = await fetch(`/api/access-accounts/${accountId}`, {
        method: "POST",
        body: form,
      });
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        setMessage({ tone: "bad", text: payload.error ?? "That did not work." });
        return;
      }

      const notes: string[] = [];
      if (payload.detail) notes.push(payload.detail);
      if (Array.isArray(payload.routers) && payload.routers.length > 0) {
        notes.push(payload.routers.join(" · "));
      }

      setMessage({
        tone: payload.ok === false ? "warn" : "good",
        text: notes.length > 0 ? notes.join(" — ") : "Done.",
      });

      if (typeof payload.password === "string") {
        setPassword(payload.password);
      }

      // The list on the server is stale after a write, so it is read again.
      router.refresh();
    } catch {
      setMessage({ tone: "bad", text: "The console could not be reached." });
    } finally {
      setBusy(null);
    }
  }

  const disabled = busy !== null;
  const isDisabled = status === "disabled";

  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={() => setResetting((value) => !value)}
          disabled={disabled}
          className="rounded-md border border-zinc-800 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100 disabled:opacity-40"
        >
          Reset password
        </button>

        <button
          type="button"
          onClick={() => void act(isDisabled ? "enable" : "disable")}
          disabled={disabled}
          className={`rounded-md border px-2 py-1 text-[11px] transition-colors disabled:opacity-40 ${
            isDisabled
              ? "border-emerald-500/30 text-emerald-400 hover:border-emerald-500/50"
              : "border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100"
          }`}
        >
          {busy === "disable" || busy === "enable"
            ? "Working…"
            : isDisabled
              ? "Enable"
              : "Disable"}
        </button>

        <button
          type="button"
          onClick={() => void act("re-provision")}
          disabled={disabled}
          className="rounded-md border border-zinc-800 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100 disabled:opacity-40"
        >
          {busy === "re-provision" ? "Working…" : "Re-provision"}
        </button>

        {canReveal ? (
          <button
            type="button"
            onClick={() => void act("reveal")}
            disabled={disabled || !hasPassword}
            title={
              hasPassword
                ? "Read the stored password back"
                : "There is no password on this account yet"
            }
            className="rounded-md border border-zinc-800 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100 disabled:opacity-40"
          >
            {busy === "reveal" ? "Reading…" : "Reveal"}
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => {
            if (
              window.confirm(
                `Delete the access account for ${username}? The subscriber, ` +
                  "their plan and their billing stay.",
              )
            ) {
              void act("delete");
            }
          }}
          disabled={disabled}
          className="rounded-md border border-rose-500/30 px-2 py-1 text-[11px] text-rose-400 transition-colors hover:border-rose-500/50 disabled:opacity-40"
        >
          {busy === "delete" ? "Deleting…" : "Delete"}
        </button>
      </div>

      {resetting ? (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            void act("reset-password", { password: typed }).then(() =>
              setTyped(""),
            );
          }}
        >
          <input
            type="text"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            placeholder="new password"
            aria-label="The new password for this account"
            className="w-32 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 font-mono text-[11px] text-zinc-100 focus-ring-console placeholder:text-zinc-600 focus:border-emerald-600/60"
          />
          <Button type="submit" variant="secondary" disabled={disabled} className="px-2 py-1 text-[11px]">
            {busy === "reset-password" ? "Setting…" : "Set it"}
          </Button>
          <button
            type="button"
            onClick={() => void act("reset-password")}
            disabled={disabled}
            className="rounded-md border border-zinc-800 px-2 py-1 text-[11px] text-zinc-300 hover:border-zinc-700 disabled:opacity-40"
          >
            Generate one
          </button>
        </form>
      ) : null}

      {password ? (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1.5">
          <div className="font-mono text-[11px] text-amber-200">{password}</div>
          <div className="mt-1 flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(password);
              }}
              className="text-[10px] text-amber-300/80 underline-offset-2 hover:underline"
            >
              Copy it
            </button>
            <span className="text-[10px] text-amber-300/60">
              shown once — write it down
            </span>
          </div>
        </div>
      ) : null}

      {message ? (
        <p
          className={`max-w-[36ch] text-right text-[11px] leading-snug ${
            message.tone === "bad"
              ? "text-rose-400"
              : message.tone === "warn"
                ? "text-amber-400"
                : "text-zinc-400"
          }`}
        >
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
