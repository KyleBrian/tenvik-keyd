"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input, Textarea } from "@/components/ui";

/**
 * The operator's packages.
 *
 * A plan is the operator's own product, so the form is theirs: the name
 * the customer sees, the price they charge, the speed they sell, the cap
 * they promise, and the profile the router enforces.
 *
 * The RADIUS group is shown, because it is the binding contract between
 * the plan and the network — but it is derived unless the operator wants
 * to name it themselves, because a group has to exist and a name is the
 * only sensible thing to derive one from.
 */

export interface PlanFormValues {
  id?: string;
  name: string;
  description: string;
  price: string;
  downloadKbps: number;
  uploadKbps: number;
  dataCapGb: number;
  fairUseEnabled: boolean;
  fairUseAccess: string;
  fairUseAction: string;
  fairUseThrottleKbps: number | null;
  sessionTimeoutMinutes: number;
  onlineTimeLimitHours: number;
  maxDevices: number;
  hotspotDataLimitGb: number;
  validityDays: number;
  radiusGroup: string;
  isHotspot: boolean;
  isActive: boolean;
}

function usePlanForm(path: string, method: "POST" | "PUT") {
  const router = useRouter();
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "saved"; message: string }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);

    setState({ kind: "saving" });

    try {
      const response = await fetch(path, { method, body: data });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        detail?: string;
      };

      if (!response.ok) {
        setState({
          kind: "error",
          message: payload.error ?? "That could not be saved.",
        });
        return;
      }

      setState({
        kind: "saved",
        message: payload.detail ?? "Saved.",
      });
      form.reset();
      router.refresh();
    } catch {
      setState({
        kind: "error",
        message:
          "The platform could not be reached. Check the server and try again.",
      });
    }
  }

  return { state, onSubmit };
}

/**
 * The fields a plan is made of.
 */
function PlanFields({
  plan,
  showActive,
  defaultValidityDays = 1,
}: {
  plan?: PlanFormValues;
  showActive?: boolean;
  defaultValidityDays?: number;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Input
        label="Name"
        name="name"
        defaultValue={plan?.name ?? ""}
        placeholder="Unlimited 10 Mbps"
        hint="What the customer sees."
      />
      <Input
        label="Price (KES)"
        name="price"
        type="number"
        defaultValue={plan?.price ?? ""}
        placeholder="2000"
        hint="What they pay for this package."
      />
      <Input
        label="Download (kbps)"
        name="downloadKbps"
        type="number"
        defaultValue={plan?.downloadKbps ?? 0}
        placeholder="10000"
      />
      <Input
        label="Upload (kbps)"
        name="uploadKbps"
        type="number"
        defaultValue={plan?.uploadKbps ?? 0}
        placeholder="2000"
      />
      <Input
        label="Fair-use allowance (GB)"
        name="dataCapGb"
        type="number"
        defaultValue={plan?.dataCapGb ?? 0}
        placeholder="Unlimited"
        hint="After this allowance, the fair-use policy reduces speed; leave empty for unlimited."
      />
      <label className="flex items-center gap-2 text-[13px] text-zinc-400">
        <input
          type="checkbox"
          name="fairUseEnabled"
          defaultChecked={plan?.fairUseEnabled ?? true}
          className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 accent-emerald-600"
        />
        Enable fair-use enforcement for this package
      </label>
      <label className="block text-[13px] text-zinc-400">
        Access types covered
        <select
          name="fairUseAccess"
          defaultValue={plan?.fairUseAccess ?? "both"}
          className="mt-1 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-200"
        >
          <option value="both">Hotspot and PPPoE</option>
          <option value="hotspot">Hotspot only</option>
          <option value="pppoe">PPPoE only</option>
          <option value="none">No access type</option>
        </select>
      </label>
      <label className="block text-[13px] text-zinc-400">
        When allowance is exceeded
        <select
          name="fairUseAction"
          defaultValue={plan?.fairUseAction ?? "throttle"}
          className="mt-1 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-200"
        >
          <option value="throttle">Reduce speed</option>
          <option value="monitor_only">Monitor only; keep package speed</option>
        </select>
      </label>
      <Input
        label="Reduced speed ceiling (kbps)"
        name="fairUseThrottleKbps"
        type="number"
        defaultValue={plan?.fairUseThrottleKbps ?? ""}
        placeholder="Automatic (25% of package speed)"
        hint="Applied independently to upload and download, never above the package speed in either direction. Leave empty to use the proportional default."
      />
      <Input
        label="Session timeout (minutes)"
        name="sessionTimeoutMinutes"
        type="number"
        defaultValue={plan?.sessionTimeoutMinutes ?? 60}
        placeholder="60"
        hint="Maximum length of one login. Use 0 for no per-session timeout."
      />
      <Input
        label="Total online time (hours)"
        name="onlineTimeLimitHours"
        type="number"
        defaultValue={plan?.onlineTimeLimitHours ?? 0}
        placeholder="Unlimited"
        hint="Cumulative connected time across sessions on local MikroTik HotSpot authentication. FreeRADIUS requires its own cumulative-session counter policy. Use 0 for unlimited."
      />
      <Input
        label="Maximum simultaneous devices"
        name="maxDevices"
        type="number"
        defaultValue={plan?.maxDevices ?? 1}
        placeholder="1"
        hint="Maximum devices logged in with the same HotSpot voucher/account."
      />
      <Input
        label="Hard HotSpot data limit (GB)"
        name="hotspotDataLimitGb"
        type="number"
        defaultValue={plan?.hotspotDataLimitGb ?? 0}
        placeholder="Unlimited"
        hint="Disconnects at this total traffic limit. Separate from the fair-use speed reduction above."
      />
      <Input
        label="Hotspot access (days)"
        name="validityDays"
        type="number"
        defaultValue={plan?.validityDays ?? defaultValidityDays}
        placeholder="30"
        hint="How long a prepaid hotspot purchase lasts after activation. Router session timeout is separate."
      />
      <Input
        label="Profile / RADIUS group"
        name="radiusGroup"
        defaultValue={plan?.radiusGroup ?? ""}
        placeholder="unlimited-10m"
        hint="The name it gets on the router. Left empty, it follows the package name."
      />
      <Textarea
        label="Description"
        name="description"
        defaultValue={plan?.description ?? ""}
        rows={2}
        className="sm:col-span-2"
      />
      <label className="flex items-center gap-2 text-[13px] text-zinc-400">
        <input
          type="checkbox"
          name="isHotspot"
          defaultChecked={plan?.isHotspot ?? false}
          className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 accent-emerald-600"
        />
        Sold on the hotspot portal
      </label>
      {showActive && (
        <label className="flex items-center gap-2 text-[13px] text-zinc-400">
          <input
            type="checkbox"
            name="isActive"
            defaultChecked={plan?.isActive ?? true}
            className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 accent-emerald-600"
          />
          On sale
        </label>
      )}
    </div>
  );
}

/**
 * Add a package.
 */
export function PlanCreateForm({
  defaultValidityDays = 30,
}: {
  defaultValidityDays?: number;
}) {
  const { state, onSubmit } = usePlanForm("/api/plans", "POST");

  return (
    <form onSubmit={onSubmit}>
      <PlanFields defaultValidityDays={defaultValidityDays} />

      {state.kind === "error" && (
        <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          {state.message}
        </p>
      )}

      {state.kind === "saved" && (
        <p className="mt-3 rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
          {state.message} Push it to the routers below so the network knows
          the speed.
        </p>
      )}

      <div className="mt-4">
        <Button type="submit" disabled={state.kind === "saving"}>
          {state.kind === "saving" ? "Saving…" : "Add the package"}
        </Button>
      </div>
    </form>
  );
}

/**
 * Change a package, and push it to the routers.
 *
 * The two are separate buttons because they are separate things: saving
 * is the operator's decision and always works, and pushing is a write to
 * hardware that can fail, and it says so when it does.
 */
export function PlanRowActions({ plan }: { plan: PlanFormValues }) {
  const router = useRouter();
  const { state, onSubmit } = usePlanForm(`/api/plans/${plan.id}`, "POST");
  const [push, setPush] = useState<
    | { kind: "idle" }
    | { kind: "working" }
    | { kind: "done"; message: string }
    | { kind: "error"; message: string }
  >({ kind: "idle" });
  const [removal, setRemoval] = useState<
    | { kind: "idle" }
    | { kind: "working" }
    | { kind: "done" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  async function deletePlan() {
    if (
      !window.confirm(
        `Permanently delete “${plan.name}” from the database? This only works when no service, voucher, or price-history records use it.`,
      )
    ) {
      return;
    }

    setRemoval({ kind: "working" });
    try {
      const response = await fetch(`/api/plans/${plan.id}`, {
        method: "DELETE",
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) {
        setRemoval({
          kind: "error",
          message: payload.error ?? "The package could not be deleted.",
        });
        return;
      }

      setRemoval({ kind: "done" });
      router.refresh();
    } catch {
      setRemoval({
        kind: "error",
        message: "The platform could not be reached. The package was not confirmed deleted.",
      });
    }
  }

  async function pushToNetwork() {
    setPush({ kind: "working" });
    try {
      const body = new FormData();
      body.set("action", "network");
      const response = await fetch(`/api/plans/${plan.id}`, {
        method: "POST",
        body,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        detail?: string;
      };
      if (!response.ok) {
        setPush({
          kind: "error",
          message: payload.error ?? "The routers could not be reached.",
        });
        return;
      }
      setPush({
        kind: "done",
        message: payload.detail ?? "The profile was written to the routers.",
      });
    } catch {
      setPush({
        kind: "error",
        message: "The platform could not be reached.",
      });
    }
  }

  return (
    <div className="space-y-3">
      <form onSubmit={onSubmit}>
        <input type="hidden" name="action" value="update" />
        <PlanFields plan={plan} showActive />

        {state.kind === "error" && (
          <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
            {state.message}
          </p>
        )}

        {state.kind === "saved" && (
          <p className="mt-3 rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
            Saved. Push it to the routers so the network enforces the speed.
          </p>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={state.kind === "saving"}>
            {state.kind === "saving" ? "Saving…" : "Save"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={pushToNetwork}
            disabled={push.kind === "working" || removal.kind === "working"}
          >
            {push.kind === "working" ? "Writing…" : "Push to the routers"}
          </Button>
          <Button
            type="button"
            variant="danger"
            onClick={deletePlan}
            disabled={removal.kind === "working" || removal.kind === "done"}
          >
            {removal.kind === "working" ? "Deleting…" : "Delete package"}
          </Button>
        </div>

        {removal.kind === "error" && (
          <p role="alert" className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
            {removal.message}
          </p>
        )}

        {push.kind === "done" && (
          <p className="mt-3 rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
            {push.message}
          </p>
        )}

        {push.kind === "error" && (
          <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
            {push.message}
          </p>
        )}
      </form>
    </div>
  );
}
