"use client";

/**
 * The actions on one row of the equipment register.
 *
 * Three things live here, and they are three because they answer three
 * different questions.
 *
 *   the category cell   what IS this thing. A register that cannot be
 *                       reclassified is a list of boxes.
 *   the status cell     is it working. A technician's first question about
 *                       any piece of kit.
 *   the actions cell    everything that needs a decision: edit the details,
 *                       retire it, read its history, delete it.
 *
 * WHY THE FIRST TWO ARE SELECTS AND NOT BUTTONS
 *
 * Because they are the two changes an operator makes most, they are made in
 * the column they belong to, and they are made by choosing — never by
 * mis-clicking. A select cannot be changed by accident, and every one of
 * them leaves a movement row and an audit row behind, so a wrong one is
 * visible and reversible rather than silent.
 *
 * WHY THE EDITOR IS A PANEL AND NOT A ROW
 *
 * An item has ten fields. A row with ten fields open inside it is a table
 * that has stopped being a table, and the operator loses the register they
 * came to read. So the detail is edited in a panel that slides over the
 * list, and the list is still there underneath when it closes.
 *
 * EVERY FAILURE IS A SENTENCE
 *
 * The server sends the refusal in the operator's language — "there is
 * already an item called X on this register" — and it is shown where the
 * operator is looking, which is the row.
 */

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input, Select } from "@/components/ui";
import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_STATUSES,
  equipmentCategoryDescription,
  equipmentCategoryLabel,
  equipmentMovementLabel,
  equipmentStatusDescription,
  equipmentStatusLabel,
} from "@/lib/equipment-catalogue";

// ---------------------------------------------------------------------------
// The shapes
// ---------------------------------------------------------------------------

export interface EquipmentCustomerOption {
  id: string;
  name: string;
  accountNumber: string | null;
}

export interface EquipmentRowItem {
  id: string;
  name: string;
  category: string;
  vendor: string | null;
  model: string | null;
  serialNumber: string | null;
  ipAddress: string | null;
  location: string | null;
  status: string;
  customerId: string | null;
  customerName: string | null;
  notes: string | null;
  purchasedAt: Date | null;
}

interface EquipmentMovementRow {
  id: string;
  kind: string;
  reason: string | null;
  fromCustomerName: string | null;
  toCustomerName: string | null;
  movedByName: string | null;
  movedAt: string;
}

/**
 * A short date, for the movement log.
 *
 * The operator is reading a history, not doing arithmetic: the day is what
 * matters, and the clock is noise.
 */
function formatMovementDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

// ---------------------------------------------------------------------------
// The two inline changes
// ---------------------------------------------------------------------------

/**
 * The category cell: move the item to another category.
 */
export function EquipmentCategorySelect({
  itemId,
  category,
}: {
  itemId: string;
  category: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A category the platform does not know is still shown, because it is
  // somebody's real equipment — but it cannot be chosen again, because the
  // platform does not know what to do with it.
  const known = EQUIPMENT_CATEGORIES.some((c) => c.value === category);

  async function move(next: string) {
    if (next === category) return;

    setBusy(true);
    setError(null);

    try {
      const form = new FormData();
      form.set("action", "category");
      form.set("category", next);

      const response = await fetch(`/api/equipment/${itemId}`, {
        method: "POST",
        body: form,
      });
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(payload.error ?? "That did not work.");
        return;
      }

      router.refresh();
    } catch {
      setError("The console could not be reached.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-w-0">
      <select
        value={category}
        disabled={busy}
        onChange={(event) => void move(event.target.value)}
        aria-label="What this item is"
        title={
          known
            ? equipmentCategoryDescription(category)
            : "This category is not one the platform knows"
        }
        className="w-full max-w-[9rem] rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-[12px] text-zinc-200 focus-ring-console focus:border-emerald-500/60 disabled:opacity-50"
      >
        {!known ? <option value={category}>{category}</option> : null}
        {EQUIPMENT_CATEGORIES.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {error ? (
        <p className="mt-1 max-w-[14rem] text-[10.5px] leading-snug text-rose-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The status cell: change the state of the item.
 */
export function EquipmentStatusSelect({
  itemId,
  status,
}: {
  itemId: string;
  status: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const known = EQUIPMENT_STATUSES.some((s) => s.value === status);

  async function change(next: string) {
    if (next === status) return;

    setBusy(true);
    setError(null);

    try {
      const form = new FormData();
      form.set("action", "status");
      form.set("status", next);

      const response = await fetch(`/api/equipment/${itemId}`, {
        method: "POST",
        body: form,
      });
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(payload.error ?? "That did not work.");
        return;
      }

      router.refresh();
    } catch {
      setError("The console could not be reached.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-w-0">
      <select
        value={status}
        disabled={busy}
        onChange={(event) => void change(event.target.value)}
        aria-label="The state of this item"
        title={
          known ? equipmentStatusDescription(status) : "This state is not one the platform knows"
        }
        className="w-full max-w-[8.5rem] rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-[12px] text-zinc-200 focus-ring-console focus:border-emerald-500/60 disabled:opacity-50"
      >
        {!known ? <option value={status}>{status}</option> : null}
        {EQUIPMENT_STATUSES.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {error ? (
        <p className="mt-1 max-w-[14rem] text-[10.5px] leading-snug text-rose-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The actions cell
// ---------------------------------------------------------------------------

/**
 * The actions on one row: edit, retire, history, delete.
 */
export function EquipmentRowActions({
  item,
  customers,
}: {
  item: EquipmentRowItem;
  customers: EquipmentCustomerOption[];
}) {
  const router = useRouter();
  const [panel, setPanel] = useState<"edit" | "history" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: string; text: string } | null>(
    null,
  );

  async function act(action: string, body: Record<string, string> = {}) {
    setBusy(action);
    setMessage(null);

    try {
      const form = new FormData();
      form.set("action", action);
      for (const [key, value] of Object.entries(body)) form.set(key, value);

      const response = await fetch(`/api/equipment/${item.id}`, {
        method: "POST",
        body: form,
      });
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        setMessage({
          tone: "bad",
          text: payload.error ?? "That did not work.",
        });
        return payload;
      }

      setMessage({
        tone: "good",
        text: payload.detail ?? "Done.",
      });

      router.refresh();
      return payload;
    } catch {
      setMessage({ tone: "bad", text: "The console could not be reached." });
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function retire() {
    if (
      !window.confirm(
        `Retire ${item.name}?\n\n` +
          "It stays on the register as retired, with its history. " +
          "It stops counting as working kit.",
      )
    ) {
      return;
    }

    await act("retire");
  }

  async function remove() {
    if (
      !window.confirm(
        `Delete ${item.name} from the register?\n\n` +
          "This cannot be undone. If it has ever moved, the register will " +
          "refuse and ask you to retire it instead.",
      )
    ) {
      return;
    }

    await act("delete");
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={() => setPanel("edit")}
          className="rounded-md border border-zinc-800 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100"
        >
          Edit
        </button>

        <button
          type="button"
          onClick={() => void retire()}
          disabled={busy !== null}
          className="rounded-md border border-zinc-800 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100 disabled:opacity-40"
        >
          {busy === "retire" ? "Retiring…" : "Retire"}
        </button>

        <button
          type="button"
          onClick={() => setPanel("history")}
          className="rounded-md border border-zinc-800 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100"
        >
          History
        </button>

        <button
          type="button"
          onClick={() => void remove()}
          disabled={busy !== null}
          className="rounded-md border border-rose-500/30 px-2 py-1 text-[11px] text-rose-400 transition-colors hover:border-rose-500/50 disabled:opacity-40"
        >
          {busy === "delete" ? "Deleting…" : "Delete"}
        </button>
      </div>

      {message ? (
        <p
          className={`max-w-[34ch] text-right text-[11px] leading-snug ${
            message.tone === "bad" ? "text-rose-400" : "text-emerald-400"
          }`}
        >
          {message.text}
        </p>
      ) : null}

      {panel === "edit" ? (
        <EquipmentEditPanel
          item={item}
          customers={customers}
          onClose={() => setPanel(null)}
          onSaved={() => {
            setPanel(null);
            router.refresh();
          }}
        />
      ) : null}

      {panel === "history" ? (
        <EquipmentHistoryPanel
          itemId={item.id}
          name={item.name}
          onClose={() => setPanel(null)}
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The editor
// ---------------------------------------------------------------------------

/**
 * The editor: every field of the item, in one panel.
 */
function EquipmentEditPanel({
  item,
  customers,
  onClose,
  onSaved,
}: {
  item: EquipmentRowItem;
  customers: EquipmentCustomerOption[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(item.name);
  const [category, setCategory] = useState(item.category);
  const [vendor, setVendor] = useState(item.vendor ?? "");
  const [model, setModel] = useState(item.model ?? "");
  const [serialNumber, setSerialNumber] = useState(item.serialNumber ?? "");
  const [ipAddress, setIpAddress] = useState(item.ipAddress ?? "");
  const [location, setLocation] = useState(item.location ?? "");
  const [status, setStatus] = useState(item.status);
  const [customerId, setCustomerId] = useState(item.customerId ?? "");
  const [notes, setNotes] = useState(item.notes ?? "");
  const [purchasedAt, setPurchasedAt] = useState(
    item.purchasedAt ? item.purchasedAt.toISOString().slice(0, 10) : "",
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const knownCategory = EQUIPMENT_CATEGORIES.some((c) => c.value === category);
  const knownStatus = EQUIPMENT_STATUSES.some((s) => s.value === status);

  async function save() {
    setBusy(true);
    setError(null);

    try {
      const form = new FormData();
      form.set("action", "edit");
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

      const response = await fetch(`/api/equipment/${item.id}`, {
        method: "POST",
        body: form,
      });
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(payload.error ?? "That did not work.");
        return;
      }

      onSaved();
    } catch {
      setError("The console could not be reached.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <EquipmentPanel title={`Edit ${item.name}`} onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="Name"
          name="name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          hint="How the register finds it. It has to be unique on this account."
        />

        <Select
          label="What it is"
          name="category"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
          options={[
            ...(knownCategory
              ? []
              : [{ value: category, label: equipmentCategoryLabel(category) }]),
            ...EQUIPMENT_CATEGORIES.map((option) => ({
              value: option.value,
              label: option.label,
            })),
          ]}
          hint={
            knownCategory
              ? equipmentCategoryDescription(category)
              : "This category is not one the platform knows."
          }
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
          hint="Where it is. Changing this is recorded in the history."
        />

        <Select
          label="State"
          name="status"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          options={[
            ...(knownStatus
              ? []
              : [{ value: status, label: equipmentStatusLabel(status) }]),
            ...EQUIPMENT_STATUSES.map((option) => ({
              value: option.value,
              label: option.label,
            })),
          ]}
          hint={
            knownStatus
              ? equipmentStatusDescription(status)
              : "This state is not one the platform knows."
          }
        />

        <Select
          label="Who holds it"
          name="customerId"
          value={customerId}
          onChange={(event) => setCustomerId(event.target.value)}
          options={[
            { value: "", label: "Nobody — it is in stock" },
            // A customer who is not in the picker — one of the thousands
            // beyond its limit — must still be offered, or the select
            // would fall back to the first option and the save would
            // quietly take the box away from them.
            ...(customerId &&
            !customers.some((customer) => customer.id === customerId)
              ? [
                  {
                    value: customerId,
                    label: item.customerName ?? customerId,
                  },
                ]
              : []),
            ...customers.map((customer) => ({
              value: customer.id,
              label: customer.accountNumber
                ? `${customer.name} — ${customer.accountNumber}`
                : customer.name,
            })),
          ]}
          hint="Changing who holds it is recorded in the history."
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

      <label className="mt-3 block">
        <span className="mb-1.5 block text-[13px] text-zinc-500">Notes</span>
        <textarea
          name="notes"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          rows={3}
          placeholder="Anything a technician should know about this unit."
          className="w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus-ring-console focus:border-emerald-500/60"
        />
      </label>

      {error ? (
        <p className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-400">
          {error}
        </p>
      ) : null}

      <div className="mt-4 flex items-center gap-2">
        <Button type="button" onClick={() => void save()} disabled={busy}>
          {busy ? "Saving…" : "Save the changes"}
        </Button>
        <Button type="button" variant="secondary" onClick={onClose}>
          Close
        </Button>
      </div>
    </EquipmentPanel>
  );
}

// ---------------------------------------------------------------------------
// The history
// ---------------------------------------------------------------------------

/**
 * The movement log of one item.
 *
 * It is read when the operator asks for it, because most of the time they
 * do not want it, and a register that renders every history of every item
 * is a register nobody can scroll.
 */
function EquipmentHistoryPanel({
  itemId,
  name,
  onClose,
}: {
  itemId: string;
  name: string;
  onClose: () => void;
}) {
  const [movements, setMovements] = useState<EquipmentMovementRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await fetch(`/api/equipment/${itemId}/movements`);
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(payload.error ?? "The history could not be read.");
        return;
      }

      setMovements(payload.movements ?? []);
    } catch {
      setError("The console could not be reached.");
    }
  }, [itemId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <EquipmentPanel title={`The history of ${name}`} onClose={onClose}>
      {error ? (
        <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-400">
          {error}
        </p>
      ) : null}

      {!movements && !error ? (
        <p className="text-[13px] text-zinc-500">Reading the history…</p>
      ) : null}

      {movements && movements.length === 0 ? (
        <p className="text-[13px] leading-relaxed text-zinc-500">
          This one has never moved. It was written on the register and
          nothing has happened to it since.
        </p>
      ) : null}

      {movements && movements.length > 0 ? (
        <ol className="space-y-2">
          {movements.map((movement) => (
            <li
              key={movement.id}
              className="rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-[12px] text-zinc-400">
                  {formatMovementDate(movement.movedAt)}
                </span>
                <span className="rounded-full border border-zinc-700 px-2 py-0.5 text-[10.5px] text-zinc-400">
                  {equipmentMovementLabel(movement.kind)}
                </span>
              </div>
              <p className="mt-1 text-[13px] leading-snug text-zinc-200">
                {movement.reason ?? "Recorded."}
              </p>
              {movement.movedByName ? (
                <p className="mt-1 text-[11px] text-zinc-500">
                  by {movement.movedByName}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </EquipmentPanel>
  );
}

// ---------------------------------------------------------------------------
// The panel they share
// ---------------------------------------------------------------------------

/**
 * The panel the editor and the history are drawn in.
 *
 * It is a plain element rather than a kit primitive because the kit has no
 * dialog, and inventing one in the kit would put a modal in every product
 * screen for the sake of one screen that wanted one.
 */
function EquipmentPanel({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default bg-black/50"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative flex h-full w-full max-w-xl flex-col border-l border-zinc-800 bg-zinc-900 shadow-console"
      >
        <header className="flex items-start justify-between gap-4 border-b border-zinc-800 px-5 py-3">
          <h2 className="text-[16px] font-semibold leading-tight tracking-[-0.01em] text-zinc-100">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md border border-zinc-800 px-2 py-1 text-[11px] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-100"
          >
            Close
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}
