"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input, Select } from "@/components/ui";

/**
 * The tenant's integration settings.
 *
 * Two of them, and they belong on one page because they are both
 * operator-level configuration that is set once and then left alone:
 *
 *   * The M-Pesa Daraja credentials, which the platform uses to collect
 *     money. These were previously impossible to set — the schema had the
 *     columns, four places read them, and nothing could write them.
 *   * The address of the FreeRADIUS server, which is pushed to every
 *     MikroTik the platform wires up.
 *
 * The routers themselves stay on the network page. A router is a physical
 * machine that is registered, wired and checked; it is not a setting.
 */

/**
 * The M-Pesa credentials.
 *
 * The secret and the passkey are write-only. There is no way to read them
 * back, so a blank field means "leave it alone" — which is the only
 * sensible behaviour, because re-typing a secret wrongly breaks payments.
 */
export function MpesaSettings({
  environment,
  shortCode,
  consumerKey,
  hasConsumerSecret,
  hasPasskey,
  consumerSecretInTheClear,
  passkeyInTheClear,
}: {
  environment: string;
  shortCode: string | null;
  consumerKey: string | null;
  hasConsumerSecret: boolean;
  hasPasskey: boolean;
  consumerSecretInTheClear: boolean;
  passkeyInTheClear: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "saved" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);

    setState({ kind: "saving" });

    try {
      const response = await fetch("/api/settings/mpesa", {
        method: "POST",
        body: data,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };

      if (!response.ok) {
        setState({
          kind: "error",
          message: payload.error ?? "The credentials could not be saved.",
        });
        return;
      }

      form.reset();
      setState({ kind: "saved" });
      router.refresh();
    } catch {
      setState({
        kind: "error",
        message: "The platform could not be reached. Check the server and try again.",
      });
    }
  }

  const legacy = consumerSecretInTheClear || passkeyInTheClear;

  return (
    <form onSubmit={onSubmit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          label="Environment"
          name="environment"
          defaultValue={environment}
          options={[
            { value: "sandbox", label: "Sandbox" },
            { value: "production", label: "Production" },
          ]}
        />
        <Input
          label="Paybill / shortcode"
          name="shortCode"
          defaultValue={shortCode ?? ""}
          placeholder="174379"
        />
        <Input
          label="Consumer key"
          name="consumerKey"
          defaultValue={consumerKey ?? ""}
          placeholder="••••••••••••••••"
        />
        <Input
          label="Consumer secret"
          name="consumerSecret"
          type="password"
          placeholder={hasConsumerSecret ? "••••••••  (leave blank to keep)" : ""}
          hint="Stored encrypted. Never shown again."
        />
        <Input
          label="Passkey"
          name="passkey"
          type="password"
          placeholder={hasPasskey ? "••••••••  (leave blank to keep)" : ""}
          hint="The one used to sign the callback URL."
        />
      </div>

      {legacy && (
        <p className="mt-3 rounded-panel border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-400">
          A credential on this account is still stored in the clear. It was
          set before the platform could encrypt it. Run{" "}
          <code className="font-mono">npm run db:encrypt-secrets</code> to move
          it, then re-save it here.
        </p>
      )}

      {state.kind === "error" && (
        <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          {state.message}
        </p>
      )}

      {state.kind === "saved" && (
        <p className="mt-3 rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
          Saved. The consumer secret and the passkey are encrypted with
          APP_ENCRYPTION_KEY and are never returned by any endpoint.
        </p>
      )}

      <div className="mt-4 flex items-center gap-3">
        <Button type="submit" disabled={state.kind === "saving"}>
          {state.kind === "saving" ? "Saving…" : "Save credentials"}
        </Button>
        <p className="text-[12px] text-zinc-500">
          Register the C2B confirmation URL after setting them.
        </p>
      </div>
    </form>
  );
}

/**
 * The Airtel Money credentials.
 *
 * A Kenyan ISP whose customers hold Airtel wallets needs these to take
 * their money. The client secret is write-only, the same as the M-Pesa
 * consumer secret: a blank field means "leave it alone".
 *
 * The callback secret is the interesting one. Set it and Airtel signs its
 * callbacks with an HMAC-SHA256 over the body, and the platform refuses a
 * callback whose signature does not match. Leave it unset and the callback
 * is unauthenticated — which the console says plainly, because a callback
 * is a request to credit money.
 *
 * Either way an Airtel payment is confirmed with Airtel before anything is
 * credited.
 */
export function AirtelSettings({
  environment,
  clientId,
  hasClientSecret,
  hasCallbackSecret,
}: {
  environment: string;
  clientId: string | null;
  hasClientSecret: boolean;
  hasCallbackSecret: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "saved" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);

    setState({ kind: "saving" });

    try {
      const response = await fetch("/api/settings/airtel", {
        method: "POST",
        body: data,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };

      if (!response.ok) {
        setState({
          kind: "error",
          message: payload.error ?? "The credentials could not be saved.",
        });
        return;
      }

      form.reset();
      setState({ kind: "saved" });
      router.refresh();
    } catch {
      setState({
        kind: "error",
        message: "The platform could not be reached. Check the server and try again.",
      });
    }
  }

  return (
    <form onSubmit={onSubmit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          label="Environment"
          name="environment"
          defaultValue={environment}
          options={[
            { value: "sandbox", label: "Sandbox" },
            { value: "production", label: "Production" },
          ]}
        />
        <Input
          label="Client id"
          name="clientId"
          defaultValue={clientId ?? ""}
          placeholder="••••••••••••••••"
        />
        <Input
          label="Client secret"
          name="clientSecret"
          type="password"
          placeholder={hasClientSecret ? "••••••••  (leave blank to keep)" : ""}
          hint="Stored encrypted. Never shown again."
        />
        <Input
          label="Callback secret"
          name="callbackSecret"
          type="password"
          placeholder={hasCallbackSecret ? "••••••••  (leave blank to keep)" : ""}
          hint="Optional. When set, a callback without a matching signature is refused."
        />
      </div>

      {state.kind === "error" && (
        <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          {state.message}
        </p>
      )}

      {state.kind === "saved" && (
        <p className="mt-3 rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
          Saved. The client secret and the callback secret are encrypted with
          APP_ENCRYPTION_KEY and are never returned by any endpoint.
        </p>
      )}

      <div className="mt-4 flex items-center gap-3">
        <Button type="submit" disabled={state.kind === "saving"}>
          {state.kind === "saving" ? "Saving…" : "Save credentials"}
        </Button>
        <p className="text-[12px] text-zinc-500">
          Register the callback URL with Airtel after setting them.
        </p>
      </div>
    </form>
  );
}

/**
 * The FreeRADIUS server address.
 *
 * This is the address that is pushed to every MikroTik the platform wires
 * up, so a router pointing at the wrong server fails every login with no
 * obvious cause. Each router can override it; this is the default.
 */
export function RadiusServerSettings({
  radiusServerIp,
}: {
  radiusServerIp: string | null;
}) {
  const router = useRouter();
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);

    setState({ kind: "saving" });

    try {
      const response = await fetch("/api/network/radius", {
        method: "POST",
        body: data,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };

      if (!response.ok) {
        setState({
          kind: "error",
          message: payload.error ?? "The address could not be saved.",
        });
        return;
      }

      setState({ kind: "idle" });
      router.refresh();
    } catch {
      setState({
        kind: "error",
        message: "The platform could not be reached. Check the server and try again.",
      });
    }
  }

  return (
    <form onSubmit={onSubmit}>
      <Input
        label="FreeRADIUS server"
        name="radiusServerIp"
        defaultValue={radiusServerIp ?? ""}
        placeholder="192.0.2.1"
        hint="The address the routers authenticate against. An address, not a URL."
      />

      {state.kind === "error" && (
        <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          {state.message}
        </p>
      )}

      <div className="mt-4">
        <Button type="submit" disabled={state.kind === "saving"}>
          {state.kind === "saving" ? "Saving…" : "Save address"}
        </Button>
      </div>
    </form>
  );
}
