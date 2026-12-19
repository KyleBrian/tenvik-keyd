"use client";

/**
 * The prepaid voucher counter for both HotSpot and PPPoE access.
 *
 * Two jobs, and they are the two halves of selling a code:
 *
 *   make a batch   the operator prints a sheet of codes or writes them on
 *                  a pad, and sells them
 *   redeem a code  somebody pays, and the code becomes a subscriber whose
 *                  account exists on the router before they walk away
 *
 * The codes are shown once, when the batch is made. They are not kept in
 * the clear, so there is no "show me the codes again" — the sheet of paper
 * is the record. That is deliberate: a voucher is a bearer token for
 * money, and a list of live vouchers sitting in a database is a list of
 * things to steal.
 */

import { useState } from "react";
import { Button, Card, Input, Select } from "@/components/ui";
import { formatMoney } from "@/lib/analytics";

export interface VoucherPlan {
  id: string;
  name: string;
  priceMinor: string;
  validityDays: number;
  downloadKbps: number;
  uploadKbps: number;
  dataCapBytes: string;
  sessionTimeoutSeconds: number;
  onlineTimeLimitSeconds: number;
  maxDevices: number;
  hotspotDataLimitBytes: string;
  supportsHotspot: boolean;
  supportsPppoe: boolean;
}

export interface VoucherRouter {
  id: string;
  name: string;
}

export function VoucherStore({
  plans,
  routers,
}: {
  plans: VoucherPlan[];
  routers: VoucherRouter[];
}) {
  // The default is the first plan that costs something.
  //
  // The shelf starts with a free trial on it, and a free trial first in
  // the list means a batch of codes worth nothing is one click away from
  // being made and sold. The free plan is still in the list — it is a
  // legitimate thing to sell — it is just not the one the form starts on.
  const initialPlan =
    plans.find((p) => Number(p.priceMinor) > 0) ?? plans[0];
  const [planId, setPlanId] = useState(initialPlan?.id ?? "");
  const [quantity, setQuantity] = useState("10");
  const [price, setPrice] = useState("");
  const [validityDays, setValidityDays] = useState("1");
  const selectedPlan = plans.find((plan) => plan.id === planId);
  const [accessType, setAccessType] = useState<"hotspot" | "pppoe">(initialPlan?.supportsHotspot ? "hotspot" : "pppoe");
  const accessOptions = [
    ...(selectedPlan?.supportsHotspot ? [{ value: "hotspot", label: "HotSpot" }] : []),
    ...(selectedPlan?.supportsPppoe ? [{ value: "pppoe", label: "PPPoE" }] : []),
  ];
  const [batchName, setBatchName] = useState("");
  const [generatedBatchName, setGeneratedBatchName] = useState("");
  const [batchId, setBatchId] = useState<string | null>(null);

  const [codes, setCodes] = useState<string[]>([]);
  const [voucherIds, setVoucherIds] = useState<string[]>([]);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [code, setCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [nasDeviceId, setNasDeviceId] = useState("");
  const [redeemed, setRedeemed] = useState<{
    radiusUsername: string;
    radiusPassword: string;
    router: { ok: boolean; error?: string; account?: string };
  } | null>(null);
  const [redeemError, setRedeemError] = useState<string | null>(null);

  async function makeBatch() {
    setBusy(true);
    setBatchError(null);
    setCodes([]);
    setVoucherIds([]);
    setBatchId(null);
    setGeneratedBatchName("");
    try {
      const response = await fetch("/api/vouchers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          planId,
          batchName: batchName.trim() || undefined,
          quantity: Number(quantity),
          priceMinor: price.trim() === "" ? undefined : price.trim(),
          validityDays: Number(validityDays),
          accessType,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setBatchError(payload.error ?? "the batch could not be made");
        return;
      }
      setCodes(payload.codes ?? []);
      setVoucherIds(payload.voucherIds ?? []);
      setBatchId(typeof payload.batchId === "string" ? payload.batchId : null);
      setGeneratedBatchName(
        typeof payload.batchName === "string" ? payload.batchName : "",
      );
    } catch {
      setBatchError("the batch could not be made");
    } finally {
      setBusy(false);
    }
  }

  async function redeem() {
    setBusy(true);
    setRedeemError(null);
    setRedeemed(null);
    try {
      const response = await fetch("/api/vouchers/redeem", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code,
          fullName,
          phone,
          nasDeviceId: nasDeviceId || undefined,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setRedeemError(payload.error ?? "that code could not be redeemed");
        return;
      }
      setRedeemed({
        radiusUsername: payload.radiusUsername,
        radiusPassword: payload.radiusPassword,
        router: payload.router ?? { ok: true },
      });
      setCode("");
      setFullName("");
      setPhone("");
    } catch {
      setRedeemError("that code could not be redeemed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card
        title="Make a batch"
        description="Generate a named series, then print or export it now or retrieve it from batch history."
      >
        <div className="space-y-3">
          <Select
            label="Plan"
            name="planId"
            options={plans.map((p) => ({
              value: p.id,
              label:
                p.name +
                " — " +
                (Number(p.priceMinor) > 0
                  ? formatMoney(BigInt(p.priceMinor))
                  : "free") +
                " · " +
                (p.downloadKbps / 1000).toFixed(0) +
                "/" +
                (p.uploadKbps / 1000).toFixed(0) +
                " Mbps · " +
                (Number(p.dataCapBytes) > 0
                  ? (Number(p.dataCapBytes) / (1024 ** 3)).toFixed(1) + " GB fair-use"
                  : "unlimited data") +
                (p.supportsHotspot ? " · HotSpot" : "") +
                (p.supportsPppoe ? " · PPPoE" : "") +
                (p.supportsHotspot && accessType === "hotspot"
                  ? " · " + p.validityDays + (p.validityDays === 1 ? " day access" : " days access") +
                    " · " + (p.onlineTimeLimitSeconds > 0
                      ? (p.onlineTimeLimitSeconds / 3600) + "h total online"
                      : "unlimited online time") +
                    " · " + p.maxDevices + (p.maxDevices === 1 ? " device" : " devices") +
                    (Number(p.hotspotDataLimitBytes) > 0
                      ? " · " + (Number(p.hotspotDataLimitBytes) / (1024 ** 3)).toFixed(1) + " GB hard cap"
                      : "")
                  : ""),
            }))}
            value={planId}
            onChange={(e) => {
              const nextPlanId = e.target.value;
              const nextPlan = plans.find((plan) => plan.id === nextPlanId);
              setPlanId(nextPlanId);
              setAccessType(nextPlan?.supportsHotspot ? "hotspot" : "pppoe");
            }}
          />
          <Input
            label="Batch name (optional)"
            name="batchName"
            value={batchName}
            onChange={(e) => setBatchName(e.target.value)}
            placeholder="e.g. December walk-in vouchers"
            hint="A name you can find again in voucher history"
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="How many"
              name="quantity"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
            <Select
              label="Code expires in"
              name="validityDays"
              options={[
                { value: "1", label: "1 day" },
                { value: "7", label: "7 days" },
                { value: "30", label: "30 days" },
              ]}
              value={validityDays}
              onChange={(e) => setValidityDays(e.target.value)}
            />
            <p className="col-span-2 text-xs text-zinc-500">This is how long an unused code can be redeemed. The access duration comes from the selected package.</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Price, in cents"
              name="priceMinor"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              hint="Leave blank to use the plan's price"
            />
            <div className="space-y-1">
              <Select
                label="Access method"
                name="accessType"
                options={accessOptions}
                value={accessType}
                onChange={(e) => setAccessType(e.target.value as "hotspot" | "pppoe")}
              />
              <p className="text-xs text-zinc-500">
                Choose how this prepaid code will authenticate.
              </p>
            </div>
          </div>

          <Button disabled={busy || !planId} onClick={() => void makeBatch()}>
            {busy ? "Working…" : "Make the batch"}
          </Button>

          {batchError && (
            <p className="text-sm text-rose-500">{batchError}</p>
          )}

          {codes.length > 0 && (
            <div className="rounded-panel border border-emerald-900/40 bg-emerald-950/20 p-3">
              <p className="mb-2 text-xs text-emerald-400">
                {codes.length} code{codes.length === 1 ? "" : "s"} generated.
                Print or export this series now, or retrieve it from batch history.
                {generatedBatchName ? ` · ${generatedBatchName}` : ""}
              </p>
              <div className="grid grid-cols-2 gap-1 font-mono text-xs text-zinc-200 sm:grid-cols-3">
                {codes.map((c) => (
                  <span key={c}>{c}</span>
                ))}
              </div>
              {voucherIds.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2 border-t border-emerald-900/40 pt-3">
                  <a
                    href={batchId
                      ? `/api/vouchers/print?format=sheet&batchId=${encodeURIComponent(batchId)}`
                      : `/api/vouchers/print?format=sheet&ids=${encodeURIComponent(voucherIds.join(","))}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center rounded-panel border border-emerald-700/50 bg-emerald-900/30 px-3 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-900/50"
                  >
                    Print voucher sheet
                  </a>
                  <a
                    href={batchId
                      ? `/api/vouchers/print?format=csv&batchId=${encodeURIComponent(batchId)}`
                      : `/api/vouchers/print?format=csv&ids=${encodeURIComponent(voucherIds.join(","))}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center rounded-panel border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                  >
                    Export CSV
                  </a>
                </div>
              )}
            </div>
          )}
        </div>
      </Card>

      <Card
        title="Redeem a code"
        description="Somebody pays, and the code becomes a subscriber."
      >
        <div className="space-y-3">
          <Input
            label="Code"
            name="code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="ABCD-2345"
          />
          <Input
            label="Customer name"
            name="fullName"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Walk-in customer"
          />
          <Input
            label="Phone"
            name="phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="254712345009"
            hint="E.164, used for the receipt and the expiry notice"
          />
          {routers.length > 0 && (
            <Select
              label="Put the account on"
              name="nasDeviceId"
              options={[
                { value: "", label: "Do not touch a router" },
                ...routers.map((r) => ({ value: r.id, label: r.name })),
              ]}
              value={nasDeviceId}
              onChange={(e) => setNasDeviceId(e.target.value)}
              hint="The account is created on the router before the customer leaves."
            />
          )}

          <Button
            disabled={busy || !code || !fullName || !phone}
            onClick={() => void redeem()}
          >
            {busy ? "Working…" : "Redeem it"}
          </Button>

          {redeemError && (
            <p className="text-sm text-rose-500">{redeemError}</p>
          )}

          {redeemed && (
            <div className="rounded-panel border border-emerald-900/40 bg-emerald-950/20 p-3 text-sm">
              <p className="text-emerald-400">Redeemed.</p>
              <p className="mt-2 font-mono text-xs text-zinc-300">
                account {redeemed.radiusUsername}
              </p>
              <p className="font-mono text-xs text-zinc-300">
                password {redeemed.radiusPassword}
              </p>
              <p className="mt-2 text-xs text-zinc-500">
                Write the password down now. It is not shown again.
              </p>
              {redeemed.router.ok ? (
                redeemed.router.account && (
                  <p className="mt-2 text-xs text-emerald-400">
                    The account is on the router.
                  </p>
                )
              ) : (
                <p className="mt-2 text-xs text-amber-500">
                  The account was not created on the router:{" "}
                  {redeemed.router.error}. The subscriber exists and is billed;
                  create the account from the access accounts page.
                </p>
              )}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
