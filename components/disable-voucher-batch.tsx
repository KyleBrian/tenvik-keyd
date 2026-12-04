"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";

export function DisableVoucherBatch({
  batchId,
  batchName,
  availableCount,
}: {
  batchId: string;
  batchName: string;
  availableCount: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (availableCount < 1) return null;

  async function disableBatch() {
    const confirmed = window.confirm(
      `Disable the ${availableCount} unused voucher(s) in "${batchName}"? Redeemed and expired records will not be changed.`,
    );
    if (!confirmed) return;

    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/vouchers/batches/${encodeURIComponent(batchId)}/disable`,
        { method: "POST" },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) {
        setError(payload.error ?? "The voucher batch could not be disabled.");
        return;
      }
      router.refresh();
    } catch {
      setError("The platform could not be reached.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        type="button"
        variant="danger"
        disabled={busy}
        onClick={disableBatch}
      >
        {busy ? "Disabling…" : "Disable unused"}
      </Button>
      {error && <span className="max-w-48 text-[11px] text-rose-400">{error}</span>}
    </span>
  );
}
