"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";

/**
 * Leave an organisation.
 *
 * It removes the membership — the thing that granted access — and the
 * sessions in that organisation with it. It does NOT touch the
 * password: the credential belongs to the person, and it is the same in
 * every organisation they are in.
 */
export function LeaveOrganisation({
  organisations,
}: {
  organisations: Array<{ tenantId: string; name: string; role: string }>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function leave(tenantId: string, name: string) {
    setBusy(tenantId);
    setError(null);

    try {
      const response = await fetch("/api/account/leave", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenantId }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        message?: string;
      };

      if (!response.ok) {
        setError(data.message ?? `Could not leave ${name}.`);
        setBusy(null);
        return;
      }

      setBusy(null);
      router.refresh();
    } catch {
      setError("We could not reach the server. Please try again.");
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      {error ? (
        <p className="rounded-panel border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-[13px] text-rose-300">
          {error}
        </p>
      ) : null}

      <ul className="space-y-2">
        {organisations.map((organisation) => (
          <li
            key={organisation.tenantId}
            className="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-zinc-800 px-4 py-3"
          >
            <div className="min-w-0">
              <div className="truncate text-[13px] text-zinc-200">
                {organisation.name}
              </div>
              <div className="mt-0.5 text-[11.5px] text-zinc-500">
                {organisation.role.replace(/_/g, " ")}
              </div>
            </div>

            <Button
              type="button"
              variant="danger"
              disabled={busy !== null}
              onClick={() => void leave(organisation.tenantId, organisation.name)}
            >
              {busy === organisation.tenantId ? "Leaving…" : "Leave"}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
