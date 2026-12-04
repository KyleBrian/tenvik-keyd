"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

interface Device {
  id: string;
  macAddress: string;
  name: string | null;
}

export function PortalVoucherDevices({
  voucherId,
  maxDevices,
  devices,
}: {
  voucherId: string;
  maxDevices: number;
  devices: Device[];
}) {
  const router = useRouter();
  const [macAddress, setMacAddress] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function addDevice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/portal/vouchers/${encodeURIComponent(voucherId)}/devices`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ macAddress, name }),
        },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) {
        setError(payload.error ?? "This device could not be linked.");
        return;
      }
      setMacAddress("");
      setName("");
      router.refresh();
    } catch {
      setError("The portal could not be reached.");
    } finally {
      setBusy(false);
    }
  }

  async function removeDevice(device: Device) {
    if (!window.confirm(`Remove ${device.name || device.macAddress} from this voucher? If it is online, its session will be disconnected.`)) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/portal/vouchers/${encodeURIComponent(voucherId)}/devices`,
        {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ deviceId: device.id }),
        },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) {
        setError(payload.error ?? "This device could not be removed.");
        return;
      }
      router.refresh();
    } catch {
      setError("The portal could not be reached.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 rounded-panel border border-hair bg-paper p-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium text-ink">Associated devices</h3>
        <span className="text-xs text-ink-muted">
          {devices.length} linked · {maxDevices} allowed
        </span>
      </div>
      {devices.length > 0 ? (
        <ul className="mt-2 divide-y divide-hair">
          {devices.map((device) => (
            <li key={device.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <div className="text-sm text-ink">{device.name || "Device"}</div>
                <div className="font-mono text-xs text-ink-muted">{device.macAddress}</div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => removeDevice(device)}
                className="text-xs text-rose-600 underline underline-offset-2 disabled:opacity-50"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-ink-muted">No devices have been linked to this voucher.</p>
      )}

      <p className="mt-3 text-xs leading-relaxed text-ink-muted">
        Connect the device to this Wi-Fi using the voucher first. Tenvik verifies its live router session before registering the MAC address.
      </p>
      <form onSubmit={addDevice} className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <input
          value={macAddress}
          onChange={(event) => setMacAddress(event.target.value)}
          placeholder="MAC address"
          aria-label="Device MAC address"
          required
          className="min-w-0 rounded-panel border border-hair bg-bone px-3 py-2 font-mono text-xs text-ink"
        />
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Device name (optional)"
          aria-label="Device name"
          maxLength={60}
          className="min-w-0 rounded-panel border border-hair bg-bone px-3 py-2 text-xs text-ink"
        />
        <button
          type="submit"
          disabled={busy || !macAddress.trim()}
          className="rounded-panel bg-viridian px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
        >
          {busy ? "Saving…" : "Add device"}
        </button>
      </form>
      {error ? <p role="alert" className="mt-2 text-xs text-rose-600">{error}</p> : null}
    </div>
  );
}
