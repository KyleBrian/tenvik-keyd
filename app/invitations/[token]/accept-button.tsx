"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";

/**
 * Accept the invitation.
 *
 * The token goes in the BODY of a POST, not in the URL of the request.
 *
 * It was in the URL of the PAGE — that is how the link works — but a
 * token that travels in a URL travels into every log, every browser
 * history entry and every referrer header on the way. Putting it in
 * the body of a POST keeps it out of the request line, and the page
 * replaces itself afterwards so it does not sit in the history either.
 */
export function AcceptInvitation({
  token,
  fullName,
}: {
  token: string;
  fullName: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept() {
    setBusy(true);
    setError(null);

    try {
      const response = await fetch("/api/invites/accept", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        slug?: string;
        message?: string;
      };

      if (!response.ok || !data.slug) {
        setError(data.message ?? "That invitation could not be accepted.");
        setBusy(false);
        return;
      }

      // The token is used. It does not stay in the address bar.
      router.replace(`/organisations/${data.slug}`);
      router.refresh();
    } catch {
      setError("We could not reach the server. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="rounded-panel border border-zinc-800 bg-zinc-900 p-5">
      <p className="text-[13.5px] leading-relaxed text-zinc-400">
        You are signed in as {fullName}. Accepting adds you to the
        organisation this invitation names.
      </p>

      {error ? (
        <p className="mt-4 rounded-panel border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-[13px] text-rose-300">
          {error}
        </p>
      ) : null}

      <div className="mt-4">
        <Button onClick={accept} disabled={busy}>
          {busy ? "Joining…" : "Accept the invitation"}
        </Button>
      </div>
    </div>
  );
}
