"use client";

import { useState } from "react";
import { Button } from "@/components/ui";

/**
 * "Prove it" — read the subscriber back out of FreeRADIUS.
 *
 * The platform writes an account into FreeRADIUS and then takes its word
 * for it. This button is the other half of that: it asks FreeRADIUS what
 * it actually holds and compares it against what the platform expected.
 *
 * The answer is a verdict and a list of differences. A subscriber on the
 * wrong rate limit is the single most common complaint an ISP gets, and
 * today the console cannot see it — it shows what the platform intended,
 * not what the router will give the customer.
 *
 * It never writes. Reading the account back is a diagnosis; fixing it is
 * the operator's decision, and the refresh button on the profile is the
 * way to make it.
 */

interface ReadBackState {
  username: string;
  hasPassword: boolean;
  groups: string[];
  expectedGroup: string | null;
  groupMatches: boolean;
  actual: { attribute: string; value: string }[];
  expected: { attribute: string; value: string }[];
  differences: {
    attribute: string;
    expected: string | null;
    actual: string | null;
  }[];
  matches: boolean;
  verdict: string;
}

export function RadiusReadBack({
  subscriptionId,
}: {
  subscriptionId: string;
}) {
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "loading" }
    | { kind: "ok"; readBack: ReadBackState }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  async function read() {
    setBusy(true);
    setState({ kind: "loading" });

    try {
      const response = await fetch("/api/network/radius/readback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscriptionId }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setState({
          kind: "error",
          message: data.error ?? "The account could not be read back.",
        });
        return;
      }

      if (!data.ok) {
        setState({
          kind: "error",
          message: data.error ?? "The account could not be read back.",
        });
        return;
      }

      setState({ kind: "ok", readBack: data });
    } catch {
      setState({
        kind: "error",
        message: "The console could not reach the platform.",
      });
    } finally {
      setBusy(false);
    }
  }

  /**
   * Write the account out again.
   *
   * The read-back is a diagnosis. When it fails, the question the operator
   * is really asking is "can I fix it from here?" — so the error carries
   * the button that fixes it, rather than only saying that it is broken.
   */
  async function reProvision() {
    setBusy(true);

    const form = new FormData();
    form.set("action", "refresh");

    try {
      await fetch(`/api/subscribers/${subscriptionId}`, {
        method: "POST",
        body: form,
      });
    } catch {
      // The refresh endpoint reports its own outcome; the read-back below
      // is the real verdict, so try it again either way.
    }

    await read();
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <Button
          variant="secondary"
          disabled={busy}
          onClick={read}
        >
          {busy ? "Reading…" : "Read back from FreeRADIUS"}
        </Button>
        <p className="text-[12px] text-zinc-500">
          Reads the account and compares it against the plan. Writes nothing.
        </p>
      </div>

      {state.kind === "error" ? (
        <div
          role="alert"
          className="flex flex-wrap items-start justify-between gap-3 rounded-panel border border-rose-500/40 bg-rose-500/5 p-4"
        >
          <div className="flex min-w-0 gap-3">
            <svg
              viewBox="0 0 20 20"
              width="18"
              height="18"
              className="mt-0.5 shrink-0 text-rose-500"
              fill="none"
              aria-hidden
            >
              <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.4" />
              <path d="M10 6v5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              <circle cx="10" cy="13.6" r="0.9" fill="currentColor" />
            </svg>
            <div className="min-w-0">
              <p className="text-[13.5px] font-medium text-zinc-100">
                The account could not be read back
              </p>
              <p className="mt-1 text-[12.5px] text-zinc-400">{state.message}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={reProvision}
            className="shrink-0 rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-[13px] font-medium text-zinc-200 transition-colors hover:border-zinc-700 disabled:opacity-50"
          >
            {busy ? "Re-provisioning…" : "Re-provision"}
          </button>
        </div>
      ) : null}

      {state.kind === "ok" ? (
        <div className="space-y-3">
          <p
            className={`rounded-panel border px-3 py-2 text-[12.5px] ${
              state.readBack.matches
                ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-400"
                : "border-rose-500/30 bg-rose-500/5 text-rose-500"
            }`}
          >
            {state.readBack.verdict}
          </p>

          <dl className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-zinc-500">RADIUS username</dt>
              <dd className="font-mono text-zinc-300">
                {state.readBack.username}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-zinc-500">Password row</dt>
              <dd className="font-mono text-zinc-300">
                {state.readBack.hasPassword
                  ? "present — they can authenticate"
                  : "MISSING — they cannot authenticate"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-zinc-500">Group</dt>
              <dd className="font-mono text-zinc-300">
                {state.readBack.groups.length === 0
                  ? "none"
                  : state.readBack.groups.join(", ")}
                {!state.readBack.groupMatches ? (
                  <span className="ml-1.5 text-[11px] text-rose-500">
                    expected {state.readBack.expectedGroup}
                  </span>
                ) : null}
              </dd>
            </div>
          </dl>

          {state.readBack.differences.length > 0 ? (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-[0.07em] text-zinc-500">
                  <th className="pb-1 font-semibold">Attribute</th>
                  <th className="pb-1 font-semibold">Expected</th>
                  <th className="pb-1 font-semibold">FreeRADIUS has</th>
                </tr>
              </thead>
              <tbody>
                {state.readBack.differences.map((difference) => (
                  <tr key={difference.attribute} className="border-t border-zinc-800">
                    <td className="py-1.5 font-mono text-zinc-300">
                      {difference.attribute}
                    </td>
                    <td className="py-1.5 font-mono text-emerald-400">
                      {difference.expected ?? "—"}
                    </td>
                    <td className="py-1.5 font-mono text-rose-500">
                      {difference.actual ?? "missing"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-[12px] text-zinc-500">
              Every attribute the platform expects is there, with the value it
              expects.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
