"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui";

interface RouterOption {
  id: string;
  name: string;
  nasName: string;
  connectorBound: boolean;
}

interface OperationView {
  id: string;
  operation: string;
  status: string;
  result: unknown;
  errorCode: string | null;
  attempts: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  expiresAt: string;
}

const OPERATIONS = [
  { value: "router.system.identity.read", label: "Read system identity" },
  { value: "router.system.resource.read", label: "Read system resources" },
];

export function RemoteRouterChecks({
  routers,
  canManage,
}: {
  routers: RouterOption[];
  canManage: boolean;
}) {
  const boundRouters = routers.filter((router) => router.connectorBound);
  const [routerId, setRouterId] = useState(boundRouters[0]?.id ?? "");
  useEffect(() => {
    if (!boundRouters.some((router) => router.id === routerId)) {
      setRouterId(boundRouters[0]?.id ?? "");
    }
  }, [boundRouters, routerId]);
  const [operation, setOperation] = useState(OPERATIONS[0]!.value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OperationView | null>(null);

  async function run() {
    if (!routerId || !canManage) return;
    setBusy(true);
    setError(null);
    setResult(null);

    try {
      const response = await fetch("/api/network/connectors/operations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ routerId, operation }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        operation?: { id: string; status: string };
        error?: string;
        message?: string;
      };
      if (!response.ok || !payload.operation)
        throw new Error(payload.message ?? payload.error ?? "The remote check could not be queued.");

      for (let attempt = 0; attempt < 60; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const statusResponse = await fetch(
          `/api/network/connectors/operations?id=${encodeURIComponent(payload.operation.id)}`,
          { cache: "no-store" },
        );
        const statusPayload = (await statusResponse.json().catch(() => ({}))) as {
          operation?: OperationView;
          error?: string;
        };
        if (!statusResponse.ok || !statusPayload.operation) continue;
        setResult(statusPayload.operation);
        if (["succeeded", "failed", "cancelled"].includes(statusPayload.operation.status))
          return;
      }

      setError("The operation is still pending or leased. Refresh its status or try again shortly.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The remote check failed.");
    } finally {
      setBusy(false);
    }
  }

  if (!canManage) return null;

  return (
    <section className="mt-6 border-t border-zinc-800 pt-5">
      <div>
        <h2 className="text-sm font-semibold text-zinc-100">Remote RouterOS checks</h2>
        <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-500">
          These checks run on the site&apos;s local Windows connector. They work without exposing the router&apos;s API to the internet.
          The connector supports system identity, system resource, active PPPoE session and active hotspot session reads. Session snapshots are capped at 100 rows; an oversized router response fails closed instead of returning an incomplete snapshot.
        </p>
      </div>

      {routers.length === 0 ? (
        <p className="mt-3 text-xs text-zinc-500">Register a router before requesting a remote check.</p>
      ) : boundRouters.length === 0 ? (
        <p className="mt-3 text-xs text-zinc-500">Enroll a Windows site service and bind at least one router before requesting remote checks.</p>
      ) : (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="min-w-[200px] flex-1">
            <span className="mb-1 block text-xs text-zinc-400">Router</span>
            <select
              value={routerId}
              onChange={(event) => setRouterId(event.target.value)}
              className="w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
            >
              {boundRouters.map((router) => (
                <option key={router.id} value={router.id}>{router.name} ({router.nasName})</option>
              ))}
            </select>
          </label>
          <label className="min-w-[200px] flex-1">
            <span className="mb-1 block text-xs text-zinc-400">Read operation</span>
            <select
              value={operation}
              onChange={(event) => setOperation(event.target.value)}
              className="w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
            >
              {OPERATIONS.map((item) => (
                <option key={item.value} value={item.value}>{item.label}</option>
              ))}
            </select>
          </label>
          <Button onClick={() => void run()} disabled={busy || !routerId}>
            {busy ? "Waiting for connector…" : "Run remote check"}
          </Button>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-300">
          {error}
        </p>
      )}

      {result && (
        <div className="mt-4 rounded-panel border border-zinc-800 bg-zinc-900/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-zinc-200">{result.operation}</p>
            <span className={`rounded px-2 py-0.5 text-[10px] uppercase ${result.status === "succeeded" ? "bg-emerald-500/10 text-emerald-400" : result.status === "failed" ? "bg-rose-500/10 text-rose-400" : "bg-zinc-800 text-zinc-400"}`}>
              {result.status}
            </span>
          </div>
          <p className="mt-1 text-[10px] text-zinc-500">
            Operation {result.id} · attempt {result.attempts} · {result.completedAt ? new Date(result.completedAt).toLocaleString() : "awaiting result"}
          </p>
          {result.errorCode && (
            <p className="mt-3 text-xs text-rose-400">Connector reported: {result.errorCode}</p>
          )}
          {result.result !== null && result.result !== undefined ? (
            <pre className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-zinc-950 p-3 text-xs leading-5 text-zinc-300">
              {JSON.stringify(result.result, null, 2)}
            </pre>
          ) : null}
        </div>
      )}
    </section>
  );
}
