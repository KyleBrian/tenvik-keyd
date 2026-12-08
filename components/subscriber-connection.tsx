"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card } from "@/components/ui";

interface LiveSession {
  accessType: "pppoe" | "hotspot";
  ipAddress: string | null;
  macAddress: string | null;
  uptimeSeconds: number;
  bytesIn: string;
  bytesOut: string;
}

export function SubscriberConnection({ subscriptionId }: { subscriptionId: string }) {
  const [session, setSession] = useState<LiveSession | null>(null);
  const [todayBytesIn, setTodayBytesIn] = useState<string>("0");
  const [todayBytesOut, setTodayBytesOut] = useState<string>("0");
  const [connected, setConnected] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/subscribers/${subscriptionId}/connection`, { cache: "no-store" });
      const payload = (await res.json().catch(() => ({}))) as {
        connected?: boolean;
        session?: LiveSession | null;
        today?: { bytesIn?: string; bytesOut?: string };
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error ?? "Could not read the live connection.");
      setConnected(payload.connected ?? false);
      setSession(payload.session ?? null);
      setTodayBytesIn(payload.today?.bytesIn ?? "0");
      setTodayBytesOut(payload.today?.bytesOut ?? "0");
      setError(null);
      setLastChecked(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read the live connection.");
    }
  }, [subscriptionId]);

  useEffect(() => {
    void load();
    let timer: ReturnType<typeof setInterval> | null = setInterval(() => void load(), 30000);

    function handleVisibility() {
      if (document.hidden) {
        if (timer) {
          clearInterval(timer);
          timer = null;
        }
      } else {
        if (!timer) {
          void load();
          timer = setInterval(() => void load(), 30000);
        }
      }
    }

    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [load]);

  async function disconnectAndReconnect() {
    if (!window.confirm("Disconnect this subscriber's live session so they reconnect?")) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/subscribers/${subscriptionId}/connection`, { method: "POST" });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        disconnected?: number;
        failures?: string[];
        error?: string;
      };
      if (!res.ok || !payload.ok) {
        throw new Error(
          payload.failures?.join("; ") ?? payload.error ?? "Disconnect and reconnect failed.",
        );
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Disconnect and reconnect failed.");
    } finally {
      setBusy(false);
    }
  }

  function formatUptime(seconds: number): string {
    if (seconds < 60) return `${seconds}s`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    return `${h}h ${m}m`;
  }

  function formatBytes(value: string): string {
    const n = Number(value);
    if (!Number.isFinite(n)) return value;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  return (
    <Card title="Live connection" description="Current IP and session on the router. Refreshes every 30 seconds.">
      {connected === null ? (
        <p className="text-xs text-zinc-500">Checking…</p>
      ) : connected ? (
        <>
        <dl className="space-y-2 text-sm">
          <div className="flex items-center justify-between gap-3">
            <dt className="shrink-0 text-[13px] text-zinc-500">Status</dt>
            <dd className="text-[13.5px] text-emerald-400">Connected</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="shrink-0 text-[13px] text-zinc-500">IP address</dt>
            <dd className="font-mono text-[12.5px] text-zinc-200">{session?.ipAddress ?? "—"}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="shrink-0 text-[13px] text-zinc-500">MAC</dt>
            <dd className="font-mono text-[12.5px] text-zinc-200">{session?.macAddress ?? "—"}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="shrink-0 text-[13px] text-zinc-500">Type</dt>
            <dd className="text-[13.5px] text-zinc-200">{session?.accessType ?? "—"}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="shrink-0 text-[13px] text-zinc-500">Uptime</dt>
            <dd className="font-mono text-[12.5px] text-zinc-200">
              {session ? formatUptime(session.uptimeSeconds) : "—"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="shrink-0 text-[13px] text-zinc-500">Downloaded</dt>
            <dd className="font-mono text-[12.5px] text-zinc-200">
              {session ? formatBytes(session.bytesIn) : "—"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="shrink-0 text-[13px] text-zinc-500">Uploaded</dt>
            <dd className="font-mono text-[12.5px] text-zinc-200">
              {session ? formatBytes(session.bytesOut) : "—"}
            </dd>
          </div>
        </dl>
        <div className="mt-3 border-t border-zinc-800 pt-3">
          <p className="mb-2 text-[12px] font-semibold text-zinc-400">Today&apos;s usage</p>
          <dl className="space-y-2 text-sm">
            <div className="flex items-center justify-between gap-3">
              <dt className="shrink-0 text-[13px] text-zinc-500">Downloaded</dt>
              <dd className="font-mono text-[12.5px] text-zinc-200">{formatBytes(todayBytesIn)}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="shrink-0 text-[13px] text-zinc-500">Uploaded</dt>
              <dd className="font-mono text-[12.5px] text-zinc-200">{formatBytes(todayBytesOut)}</dd>
            </div>
          </dl>
        </div>
        </>
      ) : (
        <p className="text-xs text-zinc-500">Not connected right now.</p>
      )}
      <div className="mt-4 flex items-center gap-2">
        <Button variant="secondary" onClick={() => void load()} disabled={busy}>
          Refresh
        </Button>
        <Button onClick={() => void disconnectAndReconnect()} disabled={busy || !connected}>
          {busy ? "Disconnecting…" : "Disconnect and reconnect"}
        </Button>
      </div>
      {lastChecked ? (
        <p className="mt-2 text-[11px] text-zinc-600">
          Last checked {lastChecked.toLocaleTimeString()}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          {error}
        </p>
      ) : null}
    </Card>
  );
}