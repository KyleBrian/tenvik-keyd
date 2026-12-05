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
 *
 * HOW FAST IT IS
 *
 * The fields that used to be compulsory are now optional and filled in by
 * the platform: the account number, and the PPPoE username. An operator
 * adding fifty subscribers at a counter should be typing a name and a
 * phone number, not a reference number.
 *
 * The two fields that were missing are here now: the site the subscriber
 * is at, and how they are connected. Those two answers are what make
 * "how many wireless subscribers do I have on the 5 Mbps plan" a question
 * the console can answer.
 *
 * FOUR SECTIONS, NOT ONE GRID
 *
 * The form used to be a flat wall of twenty fields, so the reader had no
 * idea which fields belonged together: a mistake in the network section
 * looked exactly like a mistake in the customer section. The fields are
 * now in four panels — Customer, Service, Network, Options — and each one
 * answers a different question about the same person.
 *
 * The names, the defaults and the required flags have not moved. This form
 * posts to /api/subscribers and the API reads it field by field.
 */

export interface PlanOption {
  id: string;
  name: string;
  priceMinor: number;
}

export interface SiteOption {
  id: string;
  name: string;
  region: string | null;
}

export interface RouterOption {
  id: string;
  name: string;
}

const CONNECTION_TYPES = [
  { value: "fiber", label: "Fibre" },
  { value: "wireless", label: "Wireless" },
  { value: "fixed_wireless", label: "Fixed wireless" },
  { value: "hotspot", label: "Hotspot" },
];

/**
 * A titled group of fields.
 *
 * A panel, not a floating card: it sits on the page with a hairline around
 * it, the way the rest of the console sits on the page.
 */
function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-panel border border-zinc-800 bg-zinc-900 p-5">
      <h2 className="mb-4 text-[16px] font-semibold text-zinc-100">{title}</h2>
      {children}
    </section>
  );
}

/**
 * A checkbox and its label.
 *
 * The box is a field like any other — the same hairline, the same dark
 * ground — and the tick is the accent green. The label is body text; the
 * line under it is the quiet one.
 */
function CheckboxRow({
  name,
  checked,
  disabled = false,
  onChange,
  title,
  description,
  indent = false,
}: {
  name: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  title: string;
  description?: string;
  /** Indents the row under the control it belongs to. */
  indent?: boolean;
}) {
  return (
    <label className={`flex items-start gap-3 ${indent ? "ml-7" : ""}`}>
      <input
        type="checkbox"
        name={name}
        value="1"
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="mt-1 h-4 w-4 shrink-0 rounded border border-zinc-800 bg-zinc-950 accent-emerald-500 disabled:opacity-40"
      />
      <span className="min-w-0">
        <span
          className={`block text-sm ${disabled ? "text-zinc-500" : "text-zinc-200"}`}
        >
          {title}
        </span>
        {description && (
          <span className="mt-0.5 block text-[13px] text-zinc-500">
            {description}
          </span>
        )}
      </span>
    </label>
  );
}

export function SubscriberForm({
  plans,
  trialDays,
  sites = [],
  routers = [],
  nextAccountNumber = "",
}: {
  plans: PlanOption[];
  trialDays: number;
  sites?: SiteOption[];
  routers?: RouterOption[];
  nextAccountNumber?: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "error"; message: string }
    | {
        kind: "created";
        username: string;
        password: string;
        durationMs: number;
        routerNote: string | null;
      }
  >({ kind: "idle" });

  const [connectNow, setConnectNow] = useState(false);
  const [nasDeviceId, setNasDeviceId] = useState("");
  // The trial is on by default, and the auto-convert is a child of it: it
  // is an instruction about what happens WHEN a trial ends, so it stays
  // dead until there is a trial for it to apply to.
  const [trial, setTrial] = useState(true);
  const [trialAutoConvert, setTrialAutoConvert] = useState(false);
  const [isStaff, setIsStaff] = useState(false);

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
        durationMs?: number;
        router?: { ok: boolean; error?: string } | null;
        authAuthority?: string;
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
        durationMs: payload.durationMs ?? 0,
        routerNote:
          payload.router == null
            ? null
            : !payload.router.ok
              ? `The subscriber was created, but network provisioning failed: ${payload.router.error ?? "unknown error"}. The provisioning job will retry.`
              : payload.authAuthority === "freeradius"
                ? "The account was provisioned in central FreeRADIUS for the assigned NAS."
                : payload.authAuthority === "router_local"
                  ? "The account was provisioned on the selected MikroTik."
                  : "The account was provisioned using the automatic access policy.",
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
      <div className="rounded-panel border border-emerald-500/30 bg-emerald-500/10 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-emerald-400">
            The subscriber is on service.
          </p>
          <span className="font-mono text-[11px] text-emerald-400/80">
            {state.durationMs}ms
          </span>
        </div>
        <p className="mt-1 text-[13px] text-zinc-500">
          These are shown once. The platform stores them encrypted and cannot
          read them back — copy them now, or set a new password from the
          subscriber&apos;s page.
        </p>

        {state.routerNote && (
          <p className="mt-3 rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-[13px] text-zinc-300">
            {state.routerNote}
          </p>
        )}

        <dl className="mt-4 space-y-3">
          <div>
            <dt className="text-[13px] text-zinc-500">Username</dt>
            <dd className="mt-1 font-mono text-sm text-zinc-100">
              {state.username}
            </dd>
          </div>
          <div>
            <dt className="text-[13px] text-zinc-500">PPPoE password</dt>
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
    <form onSubmit={onSubmit} className="space-y-6">
      <Section title="Customer">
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
            defaultValue={nextAccountNumber}
            placeholder="ACC-0009"
            className="font-mono"
          />
          <Input label="First name" name="firstName" placeholder="Grace" />
          <Input label="Last name" name="lastName" placeholder="Wanjiru" />
          <Input
            label="Phone (E.164)"
            name="phone"
            placeholder="254712345009"
          />
          <Input
            label="Email"
            name="email"
            type="email"
            placeholder="grace@example.co.ke"
          />
          <div className="sm:col-span-2">
            <Input
              label="Location"
              name="location"
              placeholder="Kilimani, Nairobi"
            />
          </div>
        </div>
      </Section>

      <Section title="Service">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Package"
            name="planId"
            required
            options={plans.map((p) => ({
              value: p.id,
              label: `${p.name} — KES ${(p.priceMinor / 100).toLocaleString("en-KE")}${p.priceMinor === 0 ? " (free)" : ""}`,
            }))}
          />
          <Select
            label="Account type"
            name="accessType"
            defaultValue="pppoe"
            options={[
              { value: "pppoe", label: "PPPoE" },
              { value: "hotspot", label: "Hotspot" },
            ]}
          />
          <Select
            label="Authentication authority"
            name="authAuthority"
            defaultValue="automatic"
            options={[
              { value: "automatic", label: "Automatic policy" },
              { value: "freeradius", label: "Central FreeRADIUS" },
              { value: "router_local", label: "Local MikroTik" },
            ]}
            hint="Automatic uses FreeRADIUS when configured, except HotSpot subscribers assigned to a NAS or using cumulative online-time limits, which use local RouterOS."
          />
        </div>
      </Section>

      <Section title="Network">
        <div className="grid gap-4 sm:grid-cols-2">
          {sites.length > 0 && (
            <Select
              label="Site"
              name="siteId"
              options={[
                { value: "", label: "Not set" },
                ...sites.map((site) => ({
                  value: site.id,
                  label: site.region ? `${site.name} · ${site.region}` : site.name,
                })),
              ]}
            />
          )}
          <Select
            label="How they connect"
            name="connectionType"
            defaultValue="fiber"
            options={CONNECTION_TYPES}
          />
          <Input
            label="PPPoE username"
            name="radiusUsername"
            placeholder="leave blank to derive it from the account number"
            hint="The name they dial in with. Blank uses the account number"
            className="font-mono"
          />
          <Input
            label="PPPoE password"
            name="radiusPassword"
            type="password"
            placeholder="leave blank to generate one"
            hint="Generated if you leave it blank. At least 8 characters if you set one."
            className="font-mono"
          />
          <Input
            label="Latitude"
            name="latitude"
            placeholder="-1.2921"
            className="font-mono"
          />
          <Input
            label="Longitude"
            name="longitude"
            placeholder="36.8219"
            className="font-mono"
          />
        </div>

        {routers.length > 0 && (
          <div className="mt-4 rounded-panel border border-zinc-800 bg-zinc-950 p-4">
            <CheckboxRow
              name="connectNow"
              checked={connectNow}
              onChange={(event) => setConnectNow(event.target.checked)}
              title="Connect them before I finish"
              description="Writes the account onto the router now, so they can dial in the moment you hand them the password."
            />

            {connectNow && (
              <div className="ml-7 mt-4">
                <Select
                  label="Router"
                  name="nasDeviceId"
                  value={nasDeviceId}
                  onChange={(event) => setNasDeviceId(event.target.value)}
                  options={[
                    { value: "", label: "Choose a router" },
                    ...routers.map((device) => ({
                      value: device.id,
                      label: device.name,
                    })),
                  ]}
                />
              </div>
            )}
          </div>
        )}
      </Section>

      <Section title="Options">
        <div className="space-y-4">
          <div className="rounded-panel border border-zinc-800 bg-zinc-950 p-4">
            <CheckboxRow
              name="startTrial"
              checked={trial}
              onChange={(event) => setTrial(event.target.checked)}
              title={`Start a ${trialDays}-day free trial`}
              description="The subscriber gets real connectivity on the trial RADIUS profile. When the trial ends it either converts to the paid plan automatically or is suspended."
            />

            <div className="mt-3">
              <CheckboxRow
                name="trialAutoConvert"
                checked={trialAutoConvert}
                disabled={!trial}
                onChange={(event) => setTrialAutoConvert(event.target.checked)}
                title="Auto-convert when the trial ends"
                description={
                  trial
                    ? "Sends an STK push for the first payment. Without a phone number the subscription is suspended instead."
                    : "Only applies to a trial."
                }
                indent
              />
            </div>
          </div>

          <div className="rounded-panel border border-zinc-800 bg-zinc-950 p-4">
            <CheckboxRow
              name="isStaff"
              checked={isStaff}
              onChange={(event) => setIsStaff(event.target.checked)}
              title="Staff account"
              description="On the network, not on the invoice. Staff still use bandwidth and still appear in every network report — they are simply never billed."
            />
          </div>
        </div>
      </Section>

      {state.kind === "error" && (
        <p className="rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[13px] text-rose-500">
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
