"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";

/**
 * Enter the console for an organisation.
 *
 * It switches the session into the organisation — a new session, pinned
 * to that tenant — and then goes to the dashboard. The session is
 * switched first because the console is organisation-scoped: it reads
 * tenant data, and a session with no organisation cannot read any.
 */
export function EnterConsole({
  tenantId,
  archived = false,
}: {
  tenantId: string;
  archived?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enter() {
    setBusy(true);
    setError(null);

    try {
      const response = await fetch("/api/auth/switch-organisation", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenantId }),
      });

      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as {
          message?: string;
        };
        setError(data.message ?? "Could not open that organisation.");
        setBusy(false);
        return;
      }

      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("We could not reach the server. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div>
      <Button onClick={enter} disabled={busy || archived}>
        {archived ? "Organisation archived" : busy ? "Opening…" : "Enter the console"}
      </Button>
      {archived ? (
        <p className="mt-2 text-[12.5px] text-zinc-500">
          Restore this organisation before opening its console.
        </p>
      ) : null}
      {error ? (
        <p className="mt-2 text-[12.5px] text-rose-300">{error}</p>
      ) : null}
    </div>
  );
}
