"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input, Select } from "@/components/ui";

/**
 * Add a subscriber.
 *
 * The subscriber's PPPoE password is generated here and shown ONCE, after
 * the subscriber is created. It is stored encrypted and there is no
 * endpoint that hands it back, so this is the only moment the operator
 * gets to write it down or send it to the customer.
 *
 * That is deliberate. A password the platform can show you at any time is
 * a password that is on every screen it appears on, in every screenshot,
 * in every shoulder-surf, in every support call.
 */

export interface PlanOption {
  id: string;
  name: string;
  priceMinor: number;
}

export function SubscriberForm({
  plans,
  trialDays,
}: {
  plans: PlanOption[];
  trialDays: number;
}) {
  const router = useRouter();
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "error"; message: string }
    | { kind: "created"; username: string; password: string }
  >({ kind: "idle" });

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);

    setState({ kind: "saving" });

    try {
      const response = await fetch("/api/subscribers", {
        method: "POST",
        body: data,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        id?: string;
        radiusUsername?: string;
        radiusPassword?: string;
      };

      if (!response.ok) {
        setState({
          kind: "error",
          message: payload.error ?? "The subscriber could not be created.",
        });
        return;
      }

      setState({
        kind: "created",
        username: payload.radiusUsername ?? "",
        password: payload.radiusPassword ?? "",
      });
      router.refresh();
    } catch {
      setState({
        kind: "error",
        message: "The platform could not be reached. Check the server and try again.",
      });
    }
  }

  if (state.kind === "created") {
    return (
      <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-5">
        <p className="text-sm font-medium text-emerald-300">
          The subscriber is on service.
        </p>
        <p className="mt-1 text-xs text-zinc-400">
          These are shown once. The platform stores them encrypted and cannot
          read them back — copy them now, or set a new password from the
          subscriber&apos;s page.
        </p>

        <dl className="mt-4 space-y-3">
          <div>
            <dt className="text-xs text-zinc-500">Username</dt>
            <dd className="mt-1 font-mono text-sm text-zinc-100">
              {state.username}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-zinc-500">PPPoE password</dt>
            <dd className="mt-1 select-all font-mono text-sm text-zinc-100">
              {state.password}
            </dd>
          </div>
        </dl>

        <div className="mt-4 flex gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              const text = `Username: ${state.username}\nPassword: ${state.password}`;
              navigator.clipboard?.writeText(text);
            }}
          >
            Copy both
          </Button>
          <Button
            variant="ghost"
            onClick={() => setState({ kind: "idle" })}
          >
            Add another
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Full name"
          name="fullName"
          required
          placeholder="Grace Wanjiru"
        />
        <Input
          label="Account number"
          name="accountNumber"
          required
          placeholder="ACC-0009"
          hint="Shown on the bill and used as the M-Pesa account reference"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Phone (E.164)"
          name="phone"
          required
          placeholder="254712345009"
          hint="Required for M-Pesa STK push and expiry notices"
        />
        <Input
          label="Email"
          name="email"
          type="email"
          placeholder="grace@example.co.ke"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          label="Plan"
          name="planId"
          required
          options={plans.map((p) => ({
            value: p.id,
            label: `${p.name} — KSh ${(p.priceMinor / 100).toLocaleString("en-KE")}${p.priceMinor === 0 ? " (free)" : ""}`,
          }))}
        />
        <Input label="Location" name="location" placeholder="Kilimani, Nairobi" />
      </div>

      <Input
        label="PPPoE password"
        name="radiusPassword"
        type="password"
        placeholder="leave blank to generate one"
        hint="Generated if you leave it blank. At least 8 characters if you set one."
      />

      <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            name="startTrial"
            value="1"
            defaultChecked
            className="mt-0.5 h-4 w-4 rounded border-zinc-700 bg-zinc-900 text-emerald-600"
          />
          <span>
            <span className="block text-sm text-zinc-200">
              Start a {trialDays}-day free trial
            </span>
            <span className="mt-0.5 block text-xs text-zinc-500">
              The subscriber gets real connectivity on the trial RADIUS
              profile. When the trial ends it either converts to the paid plan
              automatically or is suspended.
            </span>
          </span>
        </label>

        <label className="mt-3 flex items-start gap-3">
          <input
            type="checkbox"
            name="trialAutoConvert"
            value="1"
            className="mt-0.5 h-4 w-4 rounded border-zinc-700 bg-zinc-900 text-emerald-600"
          />
          <span>
            <span className="block text-sm text-zinc-200">
              Auto-convert when the trial ends
            </span>
            <span className="mt-0.5 block text-xs text-zinc-500">
              Sends an STK push for the first payment. Without a phone number
              the subscription is suspended instead.
            </span>
          </span>
        </label>
      </div>

      {state.kind === "error" && (
        <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {state.message}
        </p>
      )}

      <div className="flex gap-2 pt-1">
        <Button type="submit" disabled={state.kind === "saving"}>
          {state.kind === "saving" ? "Creating…" : "Create subscriber"}
        </Button>
      </div>
    </form>
  );
}
