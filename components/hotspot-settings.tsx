"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card } from "@/components/ui";
import { HotspotPortalPreview } from "@/components/hotspot-portal";

/**
 * Setting the hotspot portal up.
 *
 * Three things, in the order an operator does them:
 *
 *   1. What it looks like — the name, the colour, the number to call.
 *   2. What is on the shelf — which packages the customer can buy.
 *   3. Pointing a router at it — one button, and the router is done.
 *
 * The third one is the one that used to be a forum post.
 */

interface Branding {
  portalTitle: string;
  tagline: string;
  logoUrl: string;
  accent: string;
  supportPhone: string;
  supportEmail: string;
  showPackages: boolean;
  notes: string;
}

interface PlanRow {
  id: string;
  name: string;
  description: string | null;
  priceMinor: string;
  downloadKbps: number;
  uploadKbps: number;
  dataCapBytes: string;
  sessionTimeoutSeconds: number;
  onlineTimeLimitSeconds: number;
  maxDevices: number;
  hotspotDataLimitBytes: string;
  validityDays: number;
  isActive: boolean;
  isHotspot: boolean;
}

interface RouterRow {
  id: string;
  name: string;
  host: string;
  hotspotPortal: boolean;
}

export function HotspotSettings({
  portalUrl,
  operatorName,
  branding,
  plans,
  routers,
}: {
  portalUrl: string;
  operatorName: string;
  branding: Branding;
  plans: PlanRow[];
  routers: RouterRow[];
}) {
  const router = useRouter();
  const [form, setForm] = useState(branding);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [busyRouter, setBusyRouter] = useState<string | null>(null);
  const [report, setReport] = useState<{
    router: string;
    ok: boolean;
    lines: string[];
    commands: string[];
  } | null>(null);

  async function saveBranding() {
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      const response = await fetch("/api/settings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ section: "hotspot", values: form }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) {
        setError(payload.error ?? "The settings could not be saved.");
        return;
      }
      setSaved("Saved. The portal shows it on the next load.");
      router.refresh();
    } catch {
      setError("The platform could not be reached.");
    } finally {
      setSaving(false);
    }
  }

  // The rest of the console confirms a copy in the button itself, so this
  // one does too rather than leaving the operator to guess.
  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(portalUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  async function toggleShelf(plan: PlanRow) {
    setError(null);
    try {
      const response = await fetch("/api/plans", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          planId: plan.id,
          isHotspot: !plan.isHotspot,
        }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        setError(payload.error ?? "That change could not be saved.");
        return;
      }
      router.refresh();
    } catch {
      setError("The platform could not be reached.");
    }
  }

  async function pointRouter(device: RouterRow) {
    setBusyRouter(device.id);
    setError(null);
    setReport(null);
    try {
      const response = await fetch("/api/network/hotspot-portal", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nasDeviceId: device.id }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        router?: { name?: string };
        changes?: Array<{ step: string; action: string; detail?: string }>;
        commands?: string[];
      };
      if (!response.ok) {
        setError(payload.error ?? "The router could not be changed.");
        return;
      }
      setReport({
        router: payload.router?.name ?? device.name,
        ok: Boolean(payload.ok),
        lines: (payload.changes ?? []).map(
          (change) =>
            `${change.step}: ${change.action}${change.detail ? ` — ${change.detail}` : ""}`,
        ),
        commands: payload.commands ?? [],
      });
      router.refresh();
    } catch {
      setError("The platform could not be reached.");
    } finally {
      setBusyRouter(null);
    }
  }

  return (
    <div className="space-y-4">
      {error && (
        <p className="rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          {error}
        </p>
      )}

      {/* The address, in the shape the rest of the console uses for a
          value: a title with a line saying what it is, the value itself, and
          one action that confirms it happened. */}
      <Card
        title="The portal's address"
        description="Where a customer lands when they join the wifi, and what a router redirects to"
      >
        <div className="flex flex-wrap items-center gap-3">
          <code className="min-w-0 truncate rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-200">
            {portalUrl}
          </code>
          <Button variant="secondary" onClick={copyAddress}>
            {copied ? "Copied" : "Copy address"}
          </Button>
          <a
            href={portalUrl}
            className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
          >
            Open it →
          </a>
        </div>
        <p className="mt-3 text-xs text-zinc-500">
          MikroTik adds &ldquo;/login&rdquo; to it and the platform answers
          there, so this is the only address to give a router.
        </p>
      </Card>

      {/* What it looks like. */}
      <Card
        title="What it looks like"
        description="Your name, your colour, your number. Your customers never see ours."
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Name on the portal"
            value={form.portalTitle}
            placeholder={operatorName || "Your WiFi"}
            onChange={(value) => setForm({ ...form, portalTitle: value })}
          />
          <Field
            label="One line under it"
            value={form.tagline}
            placeholder="Connect to the internet"
            onChange={(value) => setForm({ ...form, tagline: value })}
          />
          <Field
            label="Logo image address"
            value={form.logoUrl}
            placeholder="https://…"
            onChange={(value) => setForm({ ...form, logoUrl: value })}
          />
          <Field
            label="Accent colour"
            value={form.accent}
            placeholder="#2E9E82"
            onChange={(value) => setForm({ ...form, accent: value })}
          />
          <Field
            label="Support number"
            value={form.supportPhone}
            placeholder="0700 000 000"
            onChange={(value) => setForm({ ...form, supportPhone: value })}
          />
          <Field
            label="Support email"
            value={form.supportEmail}
            placeholder="help@example.co.ke"
            onChange={(value) => setForm({ ...form, supportEmail: value })}
          />
          <Field
            label="Small notes"
            value={form.notes}
            placeholder="Any short note for customers"
            onChange={(value) => setForm({ ...form, notes: value })}
          />
        </div>

        <label className="mt-3 flex items-center gap-2 text-xs text-zinc-400">
          <input
            type="checkbox"
            checked={form.showPackages}
            onChange={(event) =>
              setForm({ ...form, showPackages: event.target.checked })
            }
            className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 text-emerald-600"
          />
          Offer packages on the portal
        </label>

        <div className="mt-4 flex items-center gap-3">
          <Button onClick={saveBranding} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
          {saved && <span className="text-xs text-emerald-400">{saved}</span>}
        </div>

        {/* This preview uses the same header and package cards as the public portal. */}
        <div className="mt-5 rounded-panel border border-zinc-800 bg-zinc-950 p-4">
          <p className="mb-3 text-[11px] font-medium uppercase tracking-wide text-zinc-500">
            Live customer preview
          </p>
          <HotspotPortalPreview
            branding={{
              portalTitle: form.portalTitle.trim() || `${operatorName || "Your"} WiFi`,
              tagline: form.tagline,
              logoUrl: form.logoUrl.trim() || null,
              accent: form.accent || "#3BE0A4",
              supportPhone: form.supportPhone.trim() || null,
              supportEmail: form.supportEmail.trim() || null,
              showPackages: form.showPackages,
              notes: form.notes.trim() || null,
            }}
            packages={plans
              .filter((plan) => plan.isActive && plan.isHotspot)
              .map((plan) => ({
                id: plan.id,
                name: plan.name,
                description: plan.description,
                priceMinor: plan.priceMinor,
                downloadKbps: plan.downloadKbps,
                uploadKbps: plan.uploadKbps,
                dataCapBytes: plan.dataCapBytes,
                validityDays: plan.validityDays,
                sessionTimeoutSeconds: plan.sessionTimeoutSeconds,
                onlineTimeLimitSeconds: plan.onlineTimeLimitSeconds,
                maxDevices: plan.maxDevices,
                hotspotDataLimitBytes: plan.hotspotDataLimitBytes.toString(),
              }))}
          />
        </div>
      </Card>

      {/* The shelf. */}
      <Card
        title="What is on the shelf"
        description="The packages a customer can buy on the portal"
      >
        <ul className="space-y-2">
          {plans.map((plan) => (
            <li
              key={plan.id}
              className="flex items-center justify-between gap-3 rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2.5"
            >
              <div>
                <div className="text-sm text-zinc-200">{plan.name}</div>
                <div className="font-mono text-[12px] text-zinc-500">
                  KES {Number(plan.priceMinor) / 100}
                </div>
              </div>
              <Button
                variant={plan.isHotspot ? "primary" : "secondary"}
                onClick={() => toggleShelf(plan)}
              >
                {plan.isHotspot ? "On the shelf" : "Add to the shelf"}
              </Button>
            </li>
          ))}
        </ul>
      </Card>

      {/* The live router. */}
      <HotspotLiveSetup routers={routers} />

      {/* The routers. */}
      <Card
        title="Point a router at it"
        description="One button: the portal address, the walled garden, and the setting that remembers the customer"
      >
        {routers.length === 0 ? (
          <p className="text-sm text-zinc-500">
            No router is registered yet.
          </p>
        ) : (
          <ul className="space-y-2">
            {routers.map((device) => (
              <li
                key={device.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2.5"
              >
                <div>
                  <div className="text-sm text-zinc-200">{device.name}</div>
                  <div className="font-mono text-[12px] text-zinc-500">
                    {device.host}
                    {device.hotspotPortal ? " · portal on" : ""}
                  </div>
                </div>
                <Button
                  onClick={() => pointRouter(device)}
                  disabled={busyRouter === device.id}
                >
                  {busyRouter === device.id
                    ? "Working…"
                    : device.hotspotPortal
                      ? "Point it again"
                      : "Point it at the portal"}
                </Button>
              </li>
            ))}
          </ul>
        )}

        {report && (
          <div className="mt-4 rounded-panel border border-zinc-800 bg-zinc-950 p-3">
            <p className="text-xs font-medium text-zinc-200">
              {report.router} — {report.ok ? "done" : "not finished"}
            </p>
            <ul className="mt-2 space-y-1">
              {report.lines.map((line, index) => (
                <li key={index} className="text-[11px] text-zinc-400">
                  {line}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[11px] font-medium uppercase tracking-wide text-zinc-600">
              Or run these yourself
            </p>
            <pre className="mt-1.5 overflow-x-auto rounded-md bg-zinc-900 p-2 font-mono text-[10.5px] leading-relaxed text-zinc-400">
              {report.commands.join("\n")}
            </pre>
          </div>
        )}
      </Card>
    </div>
  );
}

/**
 * The hotspot on the live router, set up from here.
 *
 * This is the replacement for pasting commands into WinBox. The operator
 * picks a router, reads what it actually has, picks the interface that
 * carries customer traffic, and presses one button. The platform writes the
 * gateway address, the customer pool, the hotspot profile and the hotspot
 * server over the RouterOS API, then reads each one back.
 *
 * Nothing is guessed: the interface comes from the router's own list, and
 * the pool has to sit inside the subnet that was typed.
 */
interface LiveState {
  interfaces: Array<{ name: string; type: string; running: boolean }>;
  servers: Array<{ name: string | null; interface: string | null; profile: string | null }>;
  profiles: string[];
  pools: string[];
  activeSessions: number;
}

function HotspotLiveSetup({ routers }: { routers: RouterRow[] }) {
  const [routerId, setRouterId] = useState(routers[0]?.id ?? "");
  const [live, setLive] = useState<LiveState | null>(null);
  const [reading, setReading] = useState(false);
  const [interfaceName, setInterfaceName] = useState("");
  const [addressCidr, setAddressCidr] = useState("10.20.0.1/24");
  const [poolRange, setPoolRange] = useState("10.20.0.10-10.20.0.254");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<{ ok: boolean; lines: string[] } | null>(null);

  async function readRouter(clearReport = true) {
    if (!routerId) return;
    setReading(true);
    setError(null);
    if (clearReport) setReport(null);
    try {
      const response = await fetch(
        `/api/network/hotspot/live?nasDeviceId=${encodeURIComponent(routerId)}`,
        { cache: "no-store" },
      );
      const payload = (await response.json().catch(() => ({}))) as Partial<LiveState> & {
        error?: string;
      };
      if (!response.ok) {
        setError(payload.error ?? "The router did not answer.");
        setLive(null);
        return;
      }
      setLive({
        interfaces: payload.interfaces ?? [],
        servers: payload.servers ?? [],
        profiles: payload.profiles ?? [],
        pools: payload.pools ?? [],
        activeSessions: payload.activeSessions ?? 0,
      });
      const bridge = (payload.interfaces ?? []).find(
        (row) => row.type.toLowerCase() === "bridge" && row.name.toLowerCase().includes("hotspot"),
      );
      const firstServerInterface = payload.servers?.[0]?.interface ?? null;
      setInterfaceName(
        firstServerInterface ?? bridge?.name ?? (payload.interfaces ?? [])[0]?.name ?? "",
      );
    } catch {
      setError("The platform could not reach the router.");
    } finally {
      setReading(false);
    }
  }

  async function createHotspot() {
    if (!routerId || !interfaceName) return;
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      const response = await fetch("/api/network/hotspot/setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nasDeviceId: routerId, interfaceName, addressCidr, poolRange }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        changes?: Array<{ step: string; action: string; detail?: string }>;
      };
      if (!response.ok) {
        setError(payload.error ?? "The router could not be changed.");
        return;
      }
      setReport({
        ok: Boolean(payload.ok),
        lines: (payload.changes ?? []).map(
          (change) =>
            `${change.step}: ${change.action}${change.detail ? ` — ${change.detail}` : ""}`,
        ),
      });
      await readRouter(false);
    } catch {
      setError("The platform could not be reached.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title="Set the hotspot up on the router"
      description="Read the live MikroTik, choose the customer interface, and let Tenvik create the hotspot over the API"
    >
      {error && (
        <p className="mb-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          {error}
        </p>
      )}

      {routers.length === 0 ? (
        <p className="text-sm text-zinc-500">No router is registered yet. Add one on the network page first.</p>
      ) : (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
            <label className="block">
              <span className="mb-1 block text-[13px] text-zinc-500">Router</span>
              <select
                value={routerId}
                onChange={(event) => {
                  setRouterId(event.target.value);
                  setLive(null);
                  setReport(null);
                }}
                className="w-full rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 focus-ring-console focus:border-emerald-600/60"
              >
                {routers.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name} — {row.host}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-end">
              <Button variant="secondary" onClick={() => readRouter()} disabled={reading}>
                {reading ? "Reading…" : live ? "Read again" : "Read the live router"}
              </Button>
            </div>
          </div>

          {live && (
            <div className="rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-[12px] text-zinc-400">
              {live.servers.length > 0 ? (
                <p>
                  Hotspot on this router:{" "}
                  <span className="text-zinc-200">
                    {live.servers.map((row) => `${row.name ?? "unnamed"} on ${row.interface ?? "?"}`).join(", ")}
                  </span>
                  {" · "}
                  {live.activeSessions} customer{live.activeSessions === 1 ? "" : "s"} online
                </p>
              ) : (
                <p>No hotspot server on this router yet.</p>
              )}
              <p className="mt-1 text-zinc-500">
                {live.interfaces.length} interface{live.interfaces.length === 1 ? "" : "s"} ·{" "}
                {live.profiles.length} profile{live.profiles.length === 1 ? "" : "s"} ·{" "}
                {live.pools.length} address pool{live.pools.length === 1 ? "" : "s"}
              </p>
            </div>
          )}

          {live && (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block">
                <span className="mb-1 block text-[13px] text-zinc-500">Customer interface</span>
                <select
                  value={interfaceName}
                  onChange={(event) => setInterfaceName(event.target.value)}
                  className="w-full rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 focus-ring-console focus:border-emerald-600/60"
                >
                  <option value="">Choose…</option>
                  {live.interfaces.map((row) => (
                    <option key={row.name} value={row.name}>
                      {row.name} ({row.type}{row.running ? ", up" : ", down"})
                    </option>
                  ))}
                </select>
              </label>
              <Field
                label="Gateway address"
                value={addressCidr}
                placeholder="10.20.0.1/24"
                onChange={setAddressCidr}
              />
              <Field
                label="Customer range"
                value={poolRange}
                placeholder="10.20.0.10-10.20.0.254"
                onChange={setPoolRange}
              />
            </div>
          )}

          {live && (
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={createHotspot} disabled={busy || !interfaceName}>
                {busy ? "Writing to the router…" : "Create the hotspot"}
              </Button>
              <p className="text-[11px] text-zinc-500">
                Runs on the live router. It changes nothing that is already there.
              </p>
            </div>
          )}

          {report && (
            <div className="rounded-panel border border-zinc-800 bg-zinc-950 p-3">
              <p className="text-xs font-medium text-zinc-200">
                {report.ok ? "The router is configured." : "Not finished."}
              </p>
              {report.ok && (
                <p className="mt-1 text-[11px] text-zinc-500">
                  Next: point the router at the portal, below. That is what serves this page to a customer.
                </p>
              )}
              <ul className="mt-2 space-y-1">
                {report.lines.map((line, index) => (
                  <li key={index} className="text-[11px] text-zinc-400">
                    {line}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[13px] text-zinc-500">{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="w-full rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 focus-ring-console placeholder:text-zinc-500 focus:border-emerald-600/60"
      />
    </label>
  );
}
