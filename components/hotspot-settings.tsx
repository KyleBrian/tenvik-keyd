"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card } from "@/components/ui";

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
}

interface PlanRow {
  id: string;
  name: string;
  priceMinor: string;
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

      {/* The address. */}
      <Card title="The portal's address">
        <div className="flex flex-wrap items-center gap-3">
          <code className="rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-200">
            {portalUrl}
          </code>
          <Button
            variant="secondary"
            onClick={() => navigator.clipboard?.writeText(portalUrl)}
          >
            Copy
          </Button>
          <a
            href={portalUrl}
            target="_blank"
            rel="noreferrer"
            className="text-xs font-medium text-emerald-400 hover:text-emerald-400"
          >
            Open it →
          </a>
        </div>
        <p className="mt-3 text-xs text-zinc-500">
          This is the address your customers land on. MikroTik appends
          &ldquo;/login&rdquo; to it, and the platform answers there.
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

        {/* A preview, because a colour on a form is not a colour on a
            phone. */}
        <div className="mt-5 rounded-panel border border-zinc-800 bg-zinc-950 p-4">
          <p className="mb-3 text-[11px] font-medium uppercase tracking-wide text-zinc-600">
            What the customer sees
          </p>
          <div className="mx-auto max-w-[280px] overflow-hidden rounded-panel border border-zinc-800 bg-[#F4F2EC]">
            <div className="flex items-center gap-2.5 border-b border-[#E3DED2] bg-[#FBFAF7] px-4 py-3">
              <span
                className="flex h-7 w-7 items-center justify-center rounded-panel text-[12px] font-bold text-white"
                style={{ background: form.accent || "#2E9E82" }}
              >
                {(form.portalTitle || operatorName || "W").slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold text-[#14181B]">
                  {form.portalTitle || operatorName || "Your WiFi"}
                </p>
                <p className="truncate text-[11px] text-[#6C7580]">
                  {form.tagline || "Connect to the internet"}
                </p>
              </div>
            </div>
            <div className="space-y-2 p-4">
              {[
                "I have a code",
                "Buy internet",
                "I paid before",
              ].map((label, index) => (
                <div
                  key={label}
                  className="flex items-center justify-between rounded-panel border border-[#E3DED2] bg-white px-4 py-3"
                >
                  <span
                    className="text-[13px] font-semibold"
                    style={{ color: index === 2 ? "#14181B" : form.accent || "#2E9E82" }}
                  >
                    {label}
                  </span>
                  <span className="text-[13px] text-[#A9B1B9]">→</span>
                </div>
              ))}
            </div>
          </div>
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
