"use client";

/**
 * Recording an item on the equipment register.
 *
 * The form is a form, not a wizard. An operator standing in a storeroom
 * with a box open wants to type what is on the label and press one button,
 * and every field that can be left blank is left blank.
 *
 * THE CATEGORY IS A CHOICE, NOT A WORD
 *
 * The picker offers six categories and describes each one. That is what
 * makes the register a register: "router" and "ONT" and "fibre box" in a
 * free-text column would leave the operator unable to answer "how many
 * routers have we got", which is the only question a register is opened for.
 *
 * EVERY FAILURE IS A SENTENCE
 *
 * A duplicate name, a bad address and a customer who is not on this
 * platform are three different mistakes with three different fixes, and the
 * server says which one it was. The message is shown under the form, where
 * the operator is looking.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input, Select } from "@/components/ui";
import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_STATUSES,
  equipmentStatusDescription,
} from "@/lib/equipment-catalogue";
import type { EquipmentCustomerOption } from "@/components/equipment-actions";

export function EquipmentCreateForm({
  customers,
}: {
  customers: EquipmentCustomerOption[];
}) {
  const router = useRouter();

  const [name, setName] = useState("");
  const [category, setCategory] = useState<string>("router");
  const [vendor, setVendor] = useState("");
  const [model, setModel] = useState("");
  const [serialNumber, setSerialNumber] = useState("");
  const [ipAddress, setIpAddress] = useState("");
  const [location, setLocation] = useState("");
  const [status, setStatus] = useState<string>("in_stock");
  const [customerId, setCustomerId] = useState("");
  const [notes, setNotes] = useState("");
  const [purchasedAt, setPurchasedAt] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setCreated(null);

    try {
      const form = new FormData();
      form.set("name", name);
      form.set("category", category);
      form.set("vendor", vendor);
      form.set("model", model);
      form.set("serialNumber", serialNumber);
      form.set("ipAddress", ipAddress);
      form.set("location", location);
      form.set("status", status);
      form.set("customerId", customerId);
      form.set("notes", notes);
      form.set("purchasedAt", purchasedAt);

      const response = await fetch("/api/equipment", {
        method: "POST",
        body: form,
      });
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(payload.error ?? "The item could not be recorded.");
        return;
      }

      setCreated(payload.name ?? name);
      setName("");
      setVendor("");
      setModel("");
      setSerialNumber("");
      setIpAddress("");
      setLocation("");
      setNotes("");
      setPurchasedAt("");
      setCustomerId("");
      router.refresh();
    } catch {
      setError("The console could not be reached.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Input
          label="Name"
          name="name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="MikroTik hEX — Westlands"
          required
          hint="How the register finds it. It has to be unique on this account."
        />

        <Input
          label="What it is"
          name="category"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
          placeholder="router, OLT, antenna…"
          list="equipment-categories"
          hint="Name it however you like. The suggestions are a starting point, not a list."
        />
        <datalist id="equipment-categories">
          {EQUIPMENT_CATEGORIES.map((option) => (
            <option key={option.value} value={option.value} />
          ))}
        </datalist>

        <Select
          label="State"
          name="status"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          options={EQUIPMENT_STATUSES.map((option) => ({
            value: option.value,
            label: option.label,
          }))}
          hint={equipmentStatusDescription(status)}
        />

        <Input
          label="Vendor"
          name="vendor"
          value={vendor}
          onChange={(event) => setVendor(event.target.value)}
          placeholder="MikroTik"
        />

        <Input
          label="Model"
          name="model"
          value={model}
          onChange={(event) => setModel(event.target.value)}
          placeholder="CCR2004-1G-12S+2XS"
        />

        <Input
          label="Serial number"
          name="serialNumber"
          value={serialNumber}
          onChange={(event) => setSerialNumber(event.target.value)}
          placeholder="2023AB12CD34"
        />

        <Input
          label="IP address"
          name="ipAddress"
          value={ipAddress}
          onChange={(event) => setIpAddress(event.target.value)}
          placeholder="10.20.0.1"
          hint="The address it is reached on. Leave it blank if it has none."
        />

        <Input
          label="Location"
          name="location"
          value={location}
          onChange={(event) => setLocation(event.target.value)}
          placeholder="Kilimani POP"
          hint="Where it is."
        />

        <Select
          label="Who holds it"
          name="customerId"
          value={customerId}
          onChange={(event) => setCustomerId(event.target.value)}
          options={[
            { value: "", label: "Nobody — it is in stock" },
            ...customers.map((customer) => ({
              value: customer.id,
              label: customer.accountNumber
                ? `${customer.name} — ${customer.accountNumber}`
                : customer.name,
            })),
          ]}
          hint="Optional. Issue it straight to a customer and the history says so."
        />

        <Input
          label="Purchased"
          name="purchasedAt"
          type="date"
          value={purchasedAt}
          onChange={(event) => setPurchasedAt(event.target.value)}
          hint="Optional. When the ISP bought it."
        />
      </div>

      <label className="block">
        <span className="mb-1.5 block text-[13px] text-zinc-500">Notes</span>
        <textarea
          name="notes"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          rows={2}
          placeholder="Anything a technician should know about this unit."
          className="w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus-ring-console focus:border-emerald-500/60"
        />
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || name.trim().length === 0}>
          {busy ? "Recording…" : "Record it on the register"}
        </Button>

        {created ? (
          <span className="text-[13px] text-emerald-400">
            {created} was written on the register.
          </span>
        ) : null}
      </div>

      {error ? (
        <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-400">
          {error}
        </p>
      ) : null}
    </form>
  );
}
