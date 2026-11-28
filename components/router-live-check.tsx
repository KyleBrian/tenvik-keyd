"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";

/**
 * The "check this router now" button.
 *
 * WHY IT IS A BUTTON AND NOT A NUMBER ON THE PAGE
 *
 * Because a number on the page is a number from the last scheduled
 * probe, and the operator pressing this button wants to know about
 * RIGHT NOW. A router that died four minutes after the probe is a router
 * that is down, and the screen has to be able to say so.
 *
 * WHY THE RESULT IS A SENTENCE
 *
 * "ETIMEDOUT" is a fact about the platform's network stack. "The router
 * at 10.44.0.2 did not answer within 4 seconds" is a fact the operator
 * can act on, and it is the one they asked for. So the endpoint answers
 * in words and this renders them.
 *
 * WHY A FAILED CHECK IS NOT AN ERROR MESSAGE
 *
 * A router that cannot be reached is the ordinary reason to press this
 * button. The panel says so in the amber the console uses for attention,
 * not in the red it uses for a fault in the platform.
 */

type Result =
  | { kind: "idle" }
  | { kind: "running" }
  | {
      kind: "done";
      reachable: boolean;
      summary: string;
      detail: string;
      checkedAt: string;
      durationMs: number;
      leases: number;
      sessions: number;
    }
  | { kind: "failed"; message: string };

export function RouterLiveCheck({ routerId }: { routerId: string }) {
  const router = useRouter();
  const [result, setResult] = useState<Result>({ kind: "idle" });

  async function check() {
    setResult({ kind: "running" });

    try {
      const response = await fetch(`/api/network/routers/${routerId}/check`, {
        method: "POST",
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        reachable?: boolean;
        summary?: string;
        detail?: string;
        checkedAt?: string;
        durationMs?: number;
        leases?: number;
        sessions?: number;
      };

      if (!response.ok) {
        setResult({
          kind: "failed",
          message: payload.error ?? "The check could not be run.",
        });
        return;
      }

      setResult({
        kind: "done",
        reachable: Boolean(payload.reachable),
        summary: payload.summary ?? "The check finished.",
        detail: payload.detail ?? "",
        checkedAt: payload.checkedAt ?? new Date().toISOString(),
        durationMs: payload.durationMs ?? 0,
        leases: payload.leases ?? 0,
        sessions: payload.sessions ?? 0,
      });

      // The check writes the router's state, so the page is re-read to
      // show it. The page is a server component, and this is the only
      // way to pick up what the check just wrote.
      router.refresh();
    } catch {
      setResult({
        kind: "failed",
        message:
          "The platform could not be reached. Check the server and try again.",
      });
    }
  }

  return (
    <div>
      <Button
        variant="secondary"
        onClick={check}
        disabled={result.kind === "running"}
      >
        {result.kind === "running" ? "Checking…" : "Check this router now"}
      </Button>

      {result.kind === "done" && (
        <div
          className={`mt-3 rounded-panel border px-4 py-3 text-sm ${
            result.reachable
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : "border-amber-500/30 bg-amber-500/10 text-amber-200"
          }`}
        >
          <p className="font-medium">{result.summary}</p>
          {result.detail ? (
            <p className="mt-1 text-[12.5px] leading-relaxed opacity-90">
              {result.detail}
            </p>
          ) : null}
          <p className="mt-1 font-mono text-[11px] opacity-70">
            {new Date(result.checkedAt).toISOString().slice(0, 19).replace("T", " ")} UTC
            {" · "}
            {result.durationMs} ms
            {result.reachable
              ? ` · ${result.leases} leases · ${result.sessions} live sessions`
              : ""}
          </p>
        </div>
      )}

      {result.kind === "failed" && (
        <div className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {result.message}
        </div>
      )}
    </div>
  );
}
