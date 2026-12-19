"use client";

/**
 * Creating an access account by hand.
 *
 * Four things are needed and no more: the subscriber the account belongs
 * to, the username they dial in with, the password, and whether it is a
 * PPPoE secret or a hotspot user. The password may be left blank, in
 * which case the platform makes one and shows it once.
 *
 * The failures are the important part. A duplicate username, a password
 * that is too short and a subscriber who already has an account are three
 * different mistakes, and each one says what to do about it.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input, Select } from "@/components/ui";

export interface AccessAccountSubscriber {
  id: string;
  name: string;
  accountNumber: string;
  username: string;
  hasAccount: boolean;
  accessType: string;
  planName: string;
}

export interface AccessAccountCreateFormProps {
  subscribers: AccessAccountSubscriber[];
  routers: Array<{ id: string; name: string }>;
  fixedAccessType?: "pppoe" | "hotspot";
}

export function AccessAccountCreateForm({
  subscribers,
  routers,
  fixedAccessType,
}: AccessAccountCreateFormProps) {
  const router = useRouter();
  const [subscriptionId, setSubscriptionId] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [accessType, setAccessType] = useState<"pppoe" | "hotspot">(fixedAccessType ?? "pppoe");
  const [routerId, setRouterId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{
    username: string;
    password: string;
    detail: string;
    routers: string[];
  } | null>(null);

  const chosen = subscribers.find((sub) => sub.id === subscriptionId) ?? null;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setCreated(null);
    setCopyState("idle");

    try {
      const form = new FormData();
      form.set("subscriptionId", subscriptionId);
      form.set("username", username);
      form.set("password", password);
      form.set("accessType", accessType);
      form.set("routerId", routerId);

      const response = await fetch("/api/access-accounts", {
        method: "POST",
        body: form,
      });
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(payload.error ?? "The account could not be created.");
        return;
      }

      setCreated({
        username: payload.username,
        password: payload.password,
        detail: payload.detail ?? "",
        routers: payload.routers ?? [],
      });
      setPassword("");
      setShowPassword(false);
      setSubscriptionId("");
      setUsername("");
      router.refresh();
    } catch {
      setError("The console could not be reached.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          className="sm:col-span-2"
          label="Subscriber"
          name="subscriptionId"
          value={subscriptionId}
          onChange={(event) => {
            const id = event.target.value;
            setSubscriptionId(id);
            // The username follows the subscriber until the operator types
            // one of their own: it is the account number, lower-cased, and
            // that is what the platform would have made for them.
            const subscriber = subscribers.find((sub) => sub.id === id);
            if (subscriber) setUsername(subscriber.username);
          }}
          options={[
            { value: "", label: "Choose a subscriber…" },
            ...subscribers.map((sub) => ({
              value: sub.id,
              label: sub.hasAccount
                ? `${sub.name} · ${sub.accountNumber} — already has an account`
                : `${sub.name} · ${sub.accountNumber}`,
            })),
          ]}
          hint={
            chosen
              ? `Plan ${chosen.planName} · the account would be ${chosen.username}`
              : "Subscribers without an account go first."
          }
        />

        <Input
          label="Username"
          name="username"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          placeholder="acc0001"
          hint="What the subscriber types to connect."
        />

        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <Input
              label="Password"
              name="password"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="leave blank for one to be made"
              hint="Eight characters or more. Blank makes one."
            />
          </div>
          <button
            type="button"
            aria-label={showPassword ? "Hide password" : "Show password"}
            aria-pressed={showPassword}
            onClick={() => setShowPassword((visible) => !visible)}
            className="mt-7 rounded-panel border border-zinc-800 px-3 py-2 text-[11px] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-100"
          >
            {showPassword ? "Hide" : "Show"}
          </button>
        </div>

        {fixedAccessType ? (
          <input type="hidden" name="accessType" value={fixedAccessType} />
        ) : (
          <Select
            label="Access type"
            name="accessType"
            value={accessType}
            onChange={(event) => setAccessType(event.target.value as "pppoe" | "hotspot")}
            options={[
              { value: "pppoe", label: "PPPoE secret" },
              { value: "hotspot", label: "Hotspot user" },
            ]}
            hint="The kind of record the router holds."
          />
        )}

        <Select
          label="Put it on a router as well"
          name="routerId"
          value={routerId}
          onChange={(event) => setRouterId(event.target.value)}
          options={[
            { value: "", label: "No — let the platform do it" },
            ...routers.map((router) => ({ value: router.id, label: router.name })),
          ]}
          hint="Optional. Choose a router to write it there too."
        />
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-zinc-800/60 pt-3">
        <Button type="submit" disabled={busy || !subscriptionId}>
          {busy ? "Creating…" : "Create the account"}
        </Button>
        <span className="text-[11px] text-zinc-500">
          {subscriptionId
            ? "The password is shown once, after it is made."
            : "Choose a subscriber first."}
        </span>
      </div>

      {error ? (
        <p
          role="alert"
          aria-live="assertive"
          className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-400"
        >
          {error}
        </p>
      ) : null}

      {created ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5"
        >
          <div className="text-sm text-amber-200">
            {created.username} was created.
          </div>
          <div className="mt-1 font-mono text-sm text-amber-100">
            {created.password}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(created.password);
                  setCopyState("copied");
                } catch {
                  setCopyState("failed");
                }
              }}
              className="text-[11px] text-amber-400/90 underline-offset-2 hover:underline"
            >
              {copyState === "copied"
                ? "Copied"
                : copyState === "failed"
                  ? "Copy unavailable"
                  : "Copy the password"}
            </button>
            <span className="text-[11px] text-amber-400/70">
              shown once — write it down or send it to the subscriber
            </span>
          </div>
          {created.detail ? (
            <p className="mt-1.5 text-[11px] text-amber-200/80">{created.detail}</p>
          ) : null}
          {created.routers.length > 0 ? (
            <p className="mt-1 text-[11px] text-amber-200/70">
              {created.routers.join(" · ")}
            </p>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}
