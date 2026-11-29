"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";

/**
 * The signed-in devices.
 *
 * A session is a row in the database, which is what makes it
 * revocable here and now rather than at its expiry.
 */
export function SessionList({
  sessions,
}: {
  sessions: Array<{
    id: string;
    tenantId: string | null;
    userAgent: string | null;
    ipAddress: string | null;
    createdAt: string;
    expiresAt: string;
    current: boolean;
  }>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function revoke(body: Record<string, unknown>) {
    setBusy("working");
    setError(null);

    try {
      const response = await fetch("/api/account/sessions", {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

      const data = (await response.json().catch(() => ({}))) as {
        message?: string;
      };

      if (!response.ok) {
        setError(data.message ?? "That session could not be revoked.");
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

  const others = sessions.filter((session) => !session.current);

  return (
    <div className="space-y-4">
      {error ? (
        <p className="rounded-panel border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-[13px] text-rose-300">
          {error}
        </p>
      ) : null}

      <ul className="space-y-2">
        {sessions.map((session) => (
          <li
            key={session.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-zinc-800 px-4 py-3"
          >
            <div className="min-w-0">
              <div className="truncate text-[13px] text-zinc-200">
                {describeAgent(session.userAgent)}
                {session.current ? (
                  <span className="ml-2 text-[11.5px] text-emerald-400">
                    this device
                  </span>
                ) : null}
              </div>
              <div className="mt-0.5 text-[11.5px] text-zinc-500">
                {session.ipAddress ?? "unknown address"} · signed in{" "}
                {new Date(session.createdAt).toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "short",
                  timeZone: "UTC",
                })}
              </div>
            </div>

            {session.current ? null : (
              <Button
                type="button"
                variant="danger"
                disabled={busy !== null}
                onClick={() => void revoke({ sessionId: session.id })}
              >
                Sign out
              </Button>
            )}
          </li>
        ))}
      </ul>

      {others.length > 0 ? (
        <Button
          type="button"
          variant="secondary"
          disabled={busy !== null}
          onClick={() => void revoke({ all: true })}
        >
          Sign out everywhere else
        </Button>
      ) : null}
    </div>
  );
}

/**
 * A readable name for a user agent.
 *
 * The point is to recognise your own laptop, not to identify a
 * stranger, so the browser and the platform are enough.
 */
function describeAgent(userAgent: string | null): string {
  if (!userAgent) return "Unknown device";

  if (/iPhone|iPad/i.test(userAgent)) return "iPhone or iPad";
  if (/Android/i.test(userAgent)) return "Android device";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return "Mac";
  if (/Windows/i.test(userAgent)) return "Windows PC";
  if (/Linux/i.test(userAgent)) return "Linux";

  return "Browser";
}
