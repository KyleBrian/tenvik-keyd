"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input, Select } from "@/components/ui";

/**
 * Raise a work order.
 *
 * The subscriber is chosen first and everything else follows from that
 * choice: the package and the site belong to the subscription, so the
 * operator does not pick them. Picking a site and a subscriber separately
 * is how a job ends up at the wrong house.
 *
 * The engineer can be named at the point of raising, or left blank and
 * named later. Both are real states — on a busy day the desk takes the call
 * before it knows who is free.
 */
export function WorkOrderCreate({
  targets,
  staff,
}: {
  targets: Array<{
    customerId: string;
    customerName: string;
    accountNumber: string;
    subscriptionId: string;
    planName: string;
    siteName: string | null;
  }>;
  staff: Array<{ id: string; fullName: string; role: string }>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    // The element is held onto rather than read off the event again after
    // the await: React hands the event back with its currentTarget cleared,
    // and the form still has to be reset once the work order is up.
    const element = event.currentTarget;
    const form = new FormData(element);

    const subscriptionId = String(form.get("subscriptionId") ?? "");
    const target = targets.find((t) => t.subscriptionId === subscriptionId);
    if (!target) {
      setError("Choose the subscriber the work is for.");
      return;
    }

    setBusy(true);
    setMessage(null);
    setError(null);

    try {
      const response = await fetch("/api/work-orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          customerId: target.customerId,
          subscriptionId: target.subscriptionId,
          kind: String(form.get("kind") ?? "install"),
          priority: String(form.get("priority") ?? "normal"),
          scheduledFor: String(form.get("scheduledFor") ?? ""),
          notes: String(form.get("notes") ?? ""),
          assignedToId: String(form.get("assignedToId") ?? ""),
        }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(data.error ?? "The work order was not raised.");
        return;
      }

      setMessage(data.detail ?? "The work order was raised.");
      element.reset();
      router.refresh();
    } catch {
      setError("Could not reach the platform.");
    } finally {
      setBusy(false);
    }
  }

  if (targets.length === 0) {
    return (
      <p className="text-[13px] text-zinc-500">
        There is nobody to raise a work order against yet. A work order is
        always against a subscriber, so add one first.
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Select
          label="Subscriber and service"
          name="subscriptionId"
          required
          options={[
            { value: "", label: "Choose a subscriber…" },
            ...targets.map((target) => ({
              value: target.subscriptionId,
              label: `${target.customerName} — ${target.accountNumber} · ${target.planName}${
                target.siteName ? ` · ${target.siteName}` : ""
              }`,
            })),
          ]}
        />
      </div>

      <Select
        label="Kind of work"
        name="kind"
        defaultValue="install"
        options={[
          { value: "install", label: "Installation" },
          { value: "repair", label: "Repair" },
          { value: "upgrade", label: "Upgrade" },
          { value: "return", label: "Return of equipment" },
        ]}
      />

      <Select
        label="Priority"
        name="priority"
        defaultValue="normal"
        options={[
          { value: "low", label: "Low" },
          { value: "normal", label: "Normal" },
          { value: "high", label: "High" },
          { value: "urgent", label: "Urgent" },
        ]}
      />

      <Input
        label="Scheduled for"
        name="scheduledFor"
        type="datetime-local"
        hint="Leave it empty for a job with no date yet."
      />

      <Select
        label="Assign to"
        name="assignedToId"
        options={[
          { value: "", label: "Nobody yet" },
          ...staff.map((person) => ({
            value: person.id,
            label: `${person.fullName} — ${person.role}`,
          })),
        ]}
      />

      <label className="block sm:col-span-2">
        <span className="mb-1.5 block text-[13px] text-zinc-500">
          What the technician needs to know
        </span>
        <textarea
          name="notes"
          rows={2}
          maxLength={2000}
          placeholder="Fault description, access instructions, the CPE serial…"
          className="w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus-ring-console focus:border-emerald-500/60"
        />
      </label>

      <div className="flex items-center gap-3 sm:col-span-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Raising…" : "Raise the work order"}
        </Button>

        {message ? (
          <span className="text-[12px] text-emerald-400">{message}</span>
        ) : null}
        {error ? <span className="text-[12px] text-rose-500">{error}</span> : null}
      </div>
    </form>
  );
}
