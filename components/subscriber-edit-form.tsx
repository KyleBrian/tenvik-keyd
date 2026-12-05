"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input, Select } from "@/components/ui";

/**
 * Edit the details of one account.
 *
 * The rule this form follows: **a field the operator did not touch is not
 * changed.** Every field is sent, and the platform works out the
 * difference between "sent empty" and "not sent" — so clearing a field
 * clears it, and a field the form never rendered is left alone.
 *
 * That distinction is why the form sends every field it renders: it is
 * simpler to be explicit about what the operator saw than to guess.
 */
export function SubscriberEditForm({
  subscriptionId,
  accountNumber,
  customer,
  subscription,
  sites,
}: {
  subscriptionId: string;
  accountNumber: string;
  customer: {
    firstName: string | null;
    lastName: string | null;
    fullName: string;
    phone: string | null;
    email: string | null;
    location: string | null;
    latitude: number | null;
    longitude: number | null;
    kraPin: string | null;
  };
  subscription: {
    radiusUsername: string;
    authAuthority: string;
    resolvedAuthAuthority: string | null;
    accountingSource: string | null;
    provisionState: string | null;
    provisionAppliedAt: Date | null;
    siteId: string | null;
    connectionType: string | null;
  };
  sites: { id: string; name: string; region: string | null }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setFailed(false);

    const form = new FormData(event.currentTarget);
    form.set("action", "edit");

    try {
      const response = await fetch(`/api/subscribers/${subscriptionId}`, {
        method: "POST",
        body: form,
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setFailed(true);
        setMessage(data.error ?? "The account could not be saved.");
        return;
      }

      setMessage(data.detail ?? "The account was updated.");
      setOpen(false);
      router.refresh();
    } catch {
      setFailed(true);
      setMessage("The console could not reach the platform.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Edit the details
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {message ? (
        <p
          className={`rounded-panel border px-3 py-2 text-xs ${
            failed
              ? "border-rose-500/20 bg-rose-500/5 text-rose-400"
              : "border-emerald-500/20 bg-emerald-500/5 text-emerald-400"
          }`}
        >
          {message}
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Full name"
          name="fullName"
          defaultValue={customer.fullName}
          required
        />
        <div>
          <span className="mb-1 block text-[13px] text-zinc-500">
            Account number
          </span>
          <p className="rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-sm text-zinc-400">
            {accountNumber}
          </p>
          <span className="mt-1 block text-[12px] text-zinc-500">
            The number they pay with. It cannot be changed.
          </span>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="First name"
          name="firstName"
          defaultValue={customer.firstName ?? ""}
        />
        <Input
          label="Last name"
          name="lastName"
          defaultValue={customer.lastName ?? ""}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Phone (E.164)"
          name="phone"
          defaultValue={customer.phone ?? ""}
          placeholder="254712345009"
        />
        <Input
          label="Email"
          name="email"
          type="email"
          defaultValue={customer.email ?? ""}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Location"
          name="location"
          defaultValue={customer.location ?? ""}
          placeholder="Kilimani, Nairobi"
        />
        <Input
          label="KRA PIN"
          name="kraPin"
          defaultValue={customer.kraPin ?? ""}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Latitude"
          name="latitude"
          defaultValue={customer.latitude ?? ""}
          placeholder="-1.2921"
        />
        <Input
          label="Longitude"
          name="longitude"
          defaultValue={customer.longitude ?? ""}
          placeholder="36.8219"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          label="Site"
          name="siteId"
          defaultValue={subscription.siteId ?? ""}
          options={[
            { value: "", label: "Not set" },
            ...sites.map((site) => ({
              value: site.id,
              label: site.region ? `${site.name} · ${site.region}` : site.name,
            })),
          ]}
          hint="The town or estate that serves them"
        />
        <Select
          label="How they connect"
          name="connectionType"
          defaultValue={subscription.connectionType ?? ""}
          options={[
            { value: "", label: "Not set" },
            { value: "fiber", label: "Fibre" },
            { value: "wireless", label: "Wireless" },
            { value: "fixed_wireless", label: "Fixed wireless" },
            { value: "hotspot", label: "Hotspot" },
          ]}
        />
      </div>

      <Input
        label="PPPoE username"
        name="radiusUsername"
        defaultValue={subscription.radiusUsername}
        hint="What they dial in with. Changing it means re-provisioning the account."
      />

      <div className="rounded-md border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-xs text-zinc-400">
        <div>
          Last applied authority: <span className="text-zinc-200">{subscription.resolvedAuthAuthority === "freeradius"
            ? "Central FreeRADIUS"
            : subscription.resolvedAuthAuthority === "router_local"
              ? "Local MikroTik"
              : "Not yet verified"}</span>
        </div>
        <div>
          Accounting source: <span className="text-zinc-200">{subscription.accountingSource === "radius"
            ? "FreeRADIUS accounting"
            : subscription.accountingSource === "routeros"
              ? "RouterOS session counters"
              : "Not yet recorded"}</span>
          {subscription.provisionAppliedAt ? ` · ${new Date(subscription.provisionAppliedAt).toLocaleString()}` : ""}
        </div>
        {subscription.provisionState === "failed" && (
          <p className="mt-1 text-amber-400">
            Latest provisioning attempt failed. The previous applied authority remains in effect.
          </p>
        )}
      </div>

      <Select
        label="Authentication authority"
        name="authAuthority"
        defaultValue={subscription.authAuthority}
        options={[
          { value: "automatic", label: "Automatic policy" },
          { value: "freeradius", label: "Central FreeRADIUS" },
          { value: "router_local", label: "Local MikroTik" },
        ]}
        hint="Changing authority queues a provisioning refresh. HotSpot subscribers assigned to a NAS or using cumulative online-time limits use local MikroTik authentication under the automatic policy."
      />

      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? "Saving…" : "Save the details"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
