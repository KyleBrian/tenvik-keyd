"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input, Select, Textarea } from "@/components/ui";
import { TEMPLATE_KEYWORDS } from "@/lib/support-settings";

/**
 * The tenant's integration settings.
 *
 * Four of them, and they belong on one page because they are all
 * operator-level configuration that is set once and then left alone:
 *
 *   * The M-Pesa Daraja account — the till the customers pay into and the
 *     credentials that move the money.
 *   * The Airtel Money client, for the customers who hold an Airtel wallet.
 *   * The support policy — how long a ticket may take and who answers it.
 *   * The guest and rogue device profiles, which are written to the routers.
 *
 * The routers themselves stay on the network page. A router is a physical
 * machine that is registered, wired and checked; it is not a setting.
 */

/**
 * A form that saves itself and says what happened.
 *
 * Every settings form in this file is a plain form post. They work without
 * JavaScript, they work on a phone in a server room, and a failure comes
 * back as a sentence rather than a status code.
 */
function useSettingsForm(path: string) {
  const router = useRouter();
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "saved" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);

    setState({ kind: "saving" });

    try {
      const response = await fetch(path, { method: "POST", body: data });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };

      if (!response.ok) {
        setState({
          kind: "error",
          message: payload.error ?? "That could not be saved.",
        });
        return;
      }

      form.reset();
      setState({ kind: "saved" });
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
 * The M-Pesa Daraja account.
 *
 * The operator's own Safaricom setup, in the order the Daraja portal shows
 * it. ONE account: the hotspot products and the fixed products pay into
 * the same number, because there was never more than one Daraja account
 * behind an operator's business.
 *
 * The consumer secret, the passkey and the initiator password are
 * write-only. There is no way to read them back, so a blank field means
 * "leave it alone" — which is the only sensible behaviour, because
 * re-typing a secret wrongly breaks payments.
 */
export function MpesaTillSettings({
  accountType,
  paybill,
  headOfficeShortCode,
  storeShortCode,
  storeTillNumber,
  consumerKey,
  hasConsumerSecret,
  hasPasskey,
  initiatorUsername,
  hasInitiatorPassword,
  nominatedPhoneNumber,
  apiVersion,
  autoRegisterCallback,
  consumerSecretInTheClear,
  passkeyInTheClear,
  initiatorPasswordInTheClear,
}: {
  accountType: "paybill" | "till";
  paybill: string;
  headOfficeShortCode: string;
  storeShortCode: string;
  storeTillNumber: string;
  consumerKey: string;
  hasConsumerSecret: boolean;
  hasPasskey: boolean;
  initiatorUsername: string;
  hasInitiatorPassword: boolean;
  nominatedPhoneNumber: string;
  apiVersion: string;
  autoRegisterCallback: boolean;
  consumerSecretInTheClear: boolean;
  passkeyInTheClear: boolean;
  initiatorPasswordInTheClear: boolean;
}) {
  const { state, onSubmit } = useSettingsForm("/api/settings/mpesa");
  const legacy =
    consumerSecretInTheClear ||
    passkeyInTheClear ||
    initiatorPasswordInTheClear;

  return (
    <form onSubmit={onSubmit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          label="Environment"
          name="environment"
          defaultValue="production"
          options={[
            { value: "production", label: "Production" },
          ]}
        />
        <Select
          label="Account type"
          name="accountType"
          defaultValue={accountType}
          options={[
            { value: "paybill", label: "Paybill" },
            { value: "till", label: "Till" },
          ]}
          hint="Both hotspot and fixed products pay into this one number."
        />
        <Input
          label="Paybill / till number"
          name="paybill"
          defaultValue={paybill}
          placeholder="Paybill or till number"
          hint="The number the customer pays to. One number serves hotspot and fixed."
        />
        <Input
          label="Head office short code"
          name="headOfficeShortCode"
          defaultValue={headOfficeShortCode}
          placeholder="Your shortcode"
          hint="Only for a till account."
        />
        <Input
          label="Store short code"
          name="storeShortCode"
          defaultValue={storeShortCode}
          placeholder="Your store shortcode"
          hint="Only if the operator has store tills."
        />
        <Input
          label="Store till number"
          name="storeTillNumber"
          defaultValue={storeTillNumber}
          placeholder="—"
        />
        <Input
          label="Consumer key"
          name="consumerKey"
          defaultValue={consumerKey}
          placeholder="••••••••••••••••"
        />
        <Input
          label="Consumer secret"
          name="consumerSecret"
          type="password"
          placeholder={hasConsumerSecret ? "••••••••  (leave blank to keep)" : ""}
          hint="Stored encrypted. Never shown again."
        />
        <Input
          label="Passkey"
          name="passkey"
          type="password"
          placeholder={hasPasskey ? "••••••••  (leave blank to keep)" : ""}
          hint="The one used to sign the callback URL."
        />
        <Input
          label="Initiator username"
          name="initiatorUsername"
          defaultValue={initiatorUsername}
          placeholder="Your Safaricom shortcode"
          hint="Usually the operator's own M-Pesa shortcode."
        />
        <Input
          label="Initiator password"
          name="initiatorPassword"
          type="password"
          placeholder={
            hasInitiatorPassword ? "••••••••  (leave blank to keep)" : ""
          }
          hint="Stored encrypted. Never shown again."
        />
        <Input
          label="Nominated phone number"
          name="nominatedPhoneNumber"
          defaultValue={nominatedPhoneNumber}
          placeholder="+254 7XX XXX XXX"
          hint="Where Safaricom sends the settlement notifications."
        />
        <Select
          label="API version"
          name="apiVersion"
          defaultValue={apiVersion}
          options={[
            { value: "v2", label: "v2" },
            { value: "v1", label: "v1" },
          ]}
        />
      </div>

      <label className="mt-3 flex items-center gap-2 text-[13px] text-zinc-400">
        <input
          type="checkbox"
          name="autoRegisterCallback"
          defaultChecked={autoRegisterCallback}
          className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 accent-emerald-600"
        />
        Register the C2B confirmation URL against this account
      </label>

      {legacy && (
        <p className="mt-3 rounded-panel border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-400">
          A credential on this account is still stored in the clear. It was
          set before the platform could encrypt it. Run{" "}
          <code className="font-mono">npm run db:encrypt-secrets</code> to move
          it, then re-save it here.
        </p>
      )}

      {state.kind === "error" && (
        <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          {state.message}
        </p>
      )}

      {state.kind === "saved" && (
        <p className="mt-3 rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
          Saved. The consumer secret, the passkey and the initiator password
          are encrypted with APP_ENCRYPTION_KEY and are never returned by any
          endpoint.
        </p>
      )}

      <div className="mt-4 flex items-center gap-3">
        <Button type="submit" disabled={state.kind === "saving"}>
          {state.kind === "saving" ? "Saving…" : "Save the M-Pesa account"}
        </Button>
        <p className="text-[12px] text-zinc-500">
          One account. Hotspot and fixed pay into the same number.
        </p>
      </div>
    </form>
  );
}

/**
 * The support policy.
 *
 * The targets, the routing and the four messages — the two the customer
 * sees and the two the agent sees.
 *
 * The templates are shown with the placeholders they may use, because an
 * operator writing a customer service message needs to know which words
 * the platform will fill in for them and which it will leave alone.
 */
export function SupportSettings({
  targetResolutionHours,
  firstResponseHours,
  preferredAction,
  forwardToEmail,
  notifyCustomerOnCreate,
  notifyCustomerSubject,
  notifyCustomerBody,
  acknowledgeBySms,
  acknowledgeSmsBody,
  notifyAgentOnCreate,
  notifyAgentSubject,
  notifyAgentBody,
  notifyAgentBySms,
  notifyAgentSmsBody,
  notifyAgentOnAssignment,
  notifyAgentOnReassignment,
  reassignmentNoticeBody,
  agentRules,
  sources,
}: {
  targetResolutionHours: number;
  firstResponseHours: number;
  preferredAction: string;
  forwardToEmail: string;
  notifyCustomerOnCreate: boolean;
  notifyCustomerSubject: string;
  notifyCustomerBody: string;
  acknowledgeBySms: boolean;
  acknowledgeSmsBody: string;
  notifyAgentOnCreate: boolean;
  notifyAgentSubject: string;
  notifyAgentBody: string;
  notifyAgentBySms: boolean;
  notifyAgentSmsBody: string;
  notifyAgentOnAssignment: boolean;
  notifyAgentOnReassignment: boolean;
  reassignmentNoticeBody: string;
  agentRules: Array<{ keyword: string; agent: string }>;
  sources: string[];
}) {
  const { state, onSubmit } = useSettingsForm("/api/settings/support");

  const ruleRows = agentRules.length > 0 ? agentRules : [{ keyword: "all", agent: "" }];

  return (
    <form onSubmit={onSubmit}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Input
          label="Resolution target (hours)"
          name="targetResolutionHours"
          type="number"
          defaultValue={targetResolutionHours}
          hint="How long a ticket may take."
        />
        <Input
          label="First response target (hours)"
          name="firstResponseHours"
          type="number"
          defaultValue={firstResponseHours}
          hint="How long before somebody answers."
        />
        <Select
          label="Incoming query"
          name="preferredAction"
          defaultValue={preferredAction}
          options={[
            { value: "ticket", label: "Open a ticket" },
            { value: "forward", label: "Forward it" },
            { value: "both", label: "Both" },
          ]}
        />
        <Input
          label="Forward queries to"
          name="forwardToEmail"
          type="email"
          defaultValue={forwardToEmail}
          placeholder="support@example.com"
          className="sm:col-span-3"
        />
      </div>

      <fieldset className="mt-5 border-t border-zinc-800 pt-4">
        <legend className="text-[13px] font-semibold text-zinc-300">
          Who answers
        </legend>
        <p className="mt-1 text-[12px] text-zinc-500">
          The first rule whose keyword appears in the ticket wins. Use{" "}
          <code className="font-mono">all</code> for everything no other rule
          caught.
        </p>

        <div className="mt-3 space-y-2">
          {ruleRows.map((rule, index) => (
            <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-2">
              <Input
                label={index === 0 ? "Keyword" : ""}
                name="agentKeyword"
                defaultValue={rule.keyword}
                placeholder="urgent"
              />
              <Input
                label={index === 0 ? "Agent" : ""}
                name="agentName"
                defaultValue={rule.agent}
                placeholder="agent@example.com"
              />
              <div className="self-end pb-1">
                <span className="text-[12px] text-zinc-600">rule {index + 1}</span>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap gap-3">
          {["portal", "phone", "email", "whatsapp", "walk-in", "agent"].map(
            (source) => (
              <label
                key={source}
                className="flex items-center gap-1.5 text-[13px] text-zinc-400"
              >
                <input
                  type="checkbox"
                  name="sources"
                  value={source}
                  defaultChecked={sources.includes(source)}
                  className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 accent-emerald-600"
                />
                {source}
              </label>
            ),
          )}
        </div>
      </fieldset>

      <fieldset className="mt-5 border-t border-zinc-800 pt-4">
        <legend className="text-[13px] font-semibold text-zinc-300">
          What the customer is told
        </legend>

        <label className="mt-3 flex items-center gap-2 text-[13px] text-zinc-400">
          <input
            type="checkbox"
            name="notifyCustomerOnCreate"
            defaultChecked={notifyCustomerOnCreate}
            className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 accent-emerald-600"
          />
          Tell the customer when a ticket is opened
        </label>

        <div className="mt-3 grid gap-3">
          <Input
            label="Subject"
            name="notifyCustomerSubject"
            defaultValue={notifyCustomerSubject}
          />
          <Textarea
            label="Message"
            name="notifyCustomerBody"
            defaultValue={notifyCustomerBody}
            rows={3}
          />
          <label className="flex items-center gap-2 text-[13px] text-zinc-400">
            <input
              type="checkbox"
              name="acknowledgeBySms"
              defaultChecked={acknowledgeBySms}
              className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 accent-emerald-600"
            />
            Also send it as an SMS
          </label>
          <Textarea
            label="SMS"
            name="acknowledgeSmsBody"
            defaultValue={acknowledgeSmsBody}
            rows={2}
          />
        </div>
      </fieldset>

      <fieldset className="mt-5 border-t border-zinc-800 pt-4">
        <legend className="text-[13px] font-semibold text-zinc-300">
          What the agent is told
        </legend>

        <label className="mt-3 flex items-center gap-2 text-[13px] text-zinc-400">
          <input
            type="checkbox"
            name="notifyAgentOnCreate"
            defaultChecked={notifyAgentOnCreate}
            className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 accent-emerald-600"
          />
          Tell the agent when a ticket is opened
        </label>
        <label className="mt-2 flex items-center gap-2 text-[13px] text-zinc-400">
          <input
            type="checkbox"
            name="notifyAgentOnAssignment"
            defaultChecked={notifyAgentOnAssignment}
            className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 accent-emerald-600"
          />
          Tell the agent when a ticket is assigned to them
        </label>
        <label className="mt-2 flex items-center gap-2 text-[13px] text-zinc-400">
          <input
            type="checkbox"
            name="notifyAgentOnReassignment"
            defaultChecked={notifyAgentOnReassignment}
            className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 accent-emerald-600"
          />
          Tell the agent when a ticket is reassigned away from them
        </label>
        <label className="mt-2 flex items-center gap-2 text-[13px] text-zinc-400">
          <input
            type="checkbox"
            name="notifyAgentBySms"
            defaultChecked={notifyAgentBySms}
            className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 accent-emerald-600"
          />
          Also send the assignment by SMS
        </label>

        <div className="mt-3 grid gap-3">
          <Input
            label="Subject"
            name="notifyAgentSubject"
            defaultValue={notifyAgentSubject}
          />
          <Textarea
            label="Message"
            name="notifyAgentBody"
            defaultValue={notifyAgentBody}
            rows={3}
          />
          <Textarea
            label="SMS"
            name="notifyAgentSmsBody"
            defaultValue={notifyAgentSmsBody}
            rows={2}
          />
          <Textarea
            label="On reassignment"
            name="reassignmentNoticeBody"
            defaultValue={reassignmentNoticeBody}
            rows={2}
          />
        </div>
      </fieldset>

      <p className="mt-4 text-[12px] text-zinc-500">
        Placeholders the platform fills in:{" "}
        {TEMPLATE_KEYWORDS.map((keyword, index) => (
          <span key={keyword}>
            {index > 0 ? ", " : ""}
            <code className="font-mono text-zinc-400">&lt;{keyword}&gt;</code>
          </span>
        ))}
        . Anything else is left exactly as typed.
      </p>

      {state.kind === "error" && (
        <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          {state.message}
        </p>
      )}

      {state.kind === "saved" && (
        <p className="mt-3 rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
          Saved. The policy is stored against your organisation.
        </p>
      )}

      <div className="mt-4">
        <Button type="submit" disabled={state.kind === "saving"}>
          {state.kind === "saving" ? "Saving…" : "Save the support policy"}
        </Button>
      </div>
    </form>
  );
}

/**
 * The guest and rogue device profiles.
 *
 * Three profiles, none of which is a product. They are written to the
 * routers as MikroTik profiles, so an operator can see what an unclaimed
 * device is allowed to do.
 */
export function AccessSettings({
  fixedGuest,
  hotspotGuest,
  rogue,
}: {
  fixedGuest: { profileName: string; downloadKbps: number; uploadKbps: number; sessionTimeoutMinutes: number };
  hotspotGuest: { profileName: string; downloadKbps: number; uploadKbps: number; sessionTimeoutMinutes: number };
  rogue: { profileName: string; downloadKbps: number; uploadKbps: number; sessionTimeoutMinutes: number };
}) {
  const { state, onSubmit } = useSettingsForm("/api/settings/access");

  const block = (
    prefix: string,
    title: string,
    detail: string,
    profile: { profileName: string; downloadKbps: number; uploadKbps: number; sessionTimeoutMinutes: number },
  ) => (
    <div className="border-t border-zinc-800 pt-4 first:border-0 first:pt-0">
      <h3 className="text-[13px] font-semibold text-zinc-300">{title}</h3>
      <p className="mt-1 text-[12px] text-zinc-500">{detail}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Input
          label="Profile name"
          name={`${prefix}ProfileName`}
          defaultValue={profile.profileName}
        />
        <Input
          label="Download limit (kbps)"
          name={`${prefix}DownloadKbps`}
          type="number"
          defaultValue={profile.downloadKbps}
        />
        <Input
          label="Upload limit (kbps)"
          name={`${prefix}UploadKbps`}
          type="number"
          defaultValue={profile.uploadKbps}
        />
        <Input
          label="Session timeout (minutes)"
          name={`${prefix}SessionTimeoutMinutes`}
          type="number"
          defaultValue={profile.sessionTimeoutMinutes}
        />
      </div>
    </div>
  );

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {block(
        "fixedGuest",
        "Fixed guest",
        "A fixed-line customer who has not paid yet.",
        fixedGuest,
      )}
      {block(
        "hotspotGuest",
        "Hotspot guest",
        "A hotspot customer who has not bought a package.",
        hotspotGuest,
      )}
      {block(
        "rogue",
        "Rogue / unregistered device",
        "A device on the network that nobody has claimed. Applies to hotspot and PPPoE alike.",
        rogue,
      )}

      {state.kind === "error" && (
        <p className="rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          {state.message}
        </p>
      )}

      {state.kind === "saved" && (
        <p className="rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
          Saved. These profiles are written to your routers from the network
          page.
        </p>
      )}

      <Button type="submit" disabled={state.kind === "saving"}>
        {state.kind === "saving" ? "Saving…" : "Save the profiles"}
      </Button>
    </form>
  );
}


/**
 * The Airtel Money credentials.
 *
 * A Kenyan ISP whose customers hold Airtel wallets needs these to take
 * their money. The client secret is write-only, the same as the M-Pesa
 * consumer secret: a blank field means "leave it alone".
 *
 * The callback secret is the interesting one. Set it and Airtel signs its
 * callbacks with an HMAC-SHA256 over the body, and the platform refuses a
 * callback whose signature does not match. Leave it unset and the callback
 * is unauthenticated — which the console says plainly, because a callback
 * is a request to credit money.
 *
 * Either way an Airtel payment is confirmed with Airtel before anything is
 * credited.
 */
export function AirtelSettings({
  clientId,
  hasClientSecret,
  hasCallbackSecret,
  clientSecretInTheClear,
  callbackSecretInTheClear,
}: {
  clientId: string | null;
  hasClientSecret: boolean;
  hasCallbackSecret: boolean;
  clientSecretInTheClear: boolean;
  callbackSecretInTheClear: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "saved" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);

    setState({ kind: "saving" });

    try {
      const response = await fetch("/api/settings/airtel", {
        method: "POST",
        body: data,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };

      if (!response.ok) {
        setState({
          kind: "error",
          message: payload.error ?? "The credentials could not be saved.",
        });
        return;
      }

      form.reset();
      setState({ kind: "saved" });
      router.refresh();
    } catch {
      setState({
        kind: "error",
        message: "The platform could not be reached. Check the server and try again.",
      });
    }
  }

  return (
    <form onSubmit={onSubmit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          label="Environment"
          name="environment"
          defaultValue="production"
          options={[
            { value: "production", label: "Production" },
          ]}
        />
        <Input
          label="Client id"
          name="clientId"
          defaultValue={clientId ?? ""}
          placeholder="••••••••••••••••"
        />
        <Input
          label="Client secret"
          name="clientSecret"
          type="password"
          placeholder={hasClientSecret ? "••••••••  (leave blank to keep)" : ""}
          hint="Stored encrypted. Never shown again."
        />
        <Input
          label="Callback secret"
          name="callbackSecret"
          type="password"
          placeholder={hasCallbackSecret ? "••••••••  (leave blank to keep)" : ""}
          hint="Optional. When set, a callback without a matching signature is refused."
        />
      </div>

      {(clientSecretInTheClear || callbackSecretInTheClear) && (
        <p className="mt-3 rounded-panel border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-400">
          An Airtel credential is still stored in the clear. Run{" "}
          <code className="font-mono">npm run db:encrypt-secrets</code> to move
          it, then re-save it here.
        </p>
      )}

      {state.kind === "error" && (
        <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          {state.message}
        </p>
      )}

      {state.kind === "saved" && (
        <p className="mt-3 rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
          Saved. The client secret and the callback secret are encrypted with
          APP_ENCRYPTION_KEY and are never returned by any endpoint.
        </p>
      )}

      <div className="mt-4 flex items-center gap-3">
        <Button type="submit" disabled={state.kind === "saving"}>
          {state.kind === "saving" ? "Saving…" : "Save credentials"}
        </Button>
        <p className="text-[12px] text-zinc-500">
          Register the callback URL with Airtel after setting them.
        </p>
      </div>
    </form>
  );
}

/**
 * The FreeRADIUS server address.
 *
 * This is the address that is pushed to every MikroTik the platform wires
 * up, so a router pointing at the wrong server fails every login with no
 * obvious cause. Each router can override it; this is the default.
 */
export function RadiusServerSettings({
  radiusServerIp,
}: {
  radiusServerIp: string | null;
}) {
  const router = useRouter();
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);

    setState({ kind: "saving" });

    try {
      const response = await fetch("/api/network/radius", {
        method: "POST",
        body: data,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };

      if (!response.ok) {
        setState({
          kind: "error",
          message: payload.error ?? "The address could not be saved.",
        });
        return;
      }

      setState({ kind: "idle" });
      router.refresh();
    } catch {
      setState({
        kind: "error",
        message: "The platform could not be reached. Check the server and try again.",
      });
    }
  }

  return (
    <form onSubmit={onSubmit}>
      <Input
        label="FreeRADIUS server"
        name="radiusServerIp"
        defaultValue={radiusServerIp ?? ""}
        placeholder="192.0.2.1"
        hint="The address the routers authenticate against. An address, not a URL."
      />

      {state.kind === "error" && (
        <p className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          {state.message}
        </p>
      )}

      <div className="mt-4">
        <Button type="submit" disabled={state.kind === "saving"}>
          {state.kind === "saving" ? "Saving…" : "Save address"}
        </Button>
      </div>
    </form>
  );
}

/**
 * The ISP-wide fair-use policy. Packages define allowances; this form
 * defines what the operator does when a subscriber exceeds one.
 */
export function FairUseSettings({
  configured,
  enabled,
  access,
  action,
  throttleKbps,
}: {
  configured: boolean;
  enabled: boolean;
  access: string;
  action: string;
  throttleKbps: number | null;
}) {
  const router = useRouter();
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "saved" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const rawThrottle = String(form.get("throttleKbps") ?? "").trim();
    setState({ kind: "saving" });
    try {
      const response = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          section: "fair_use",
          values: {
            enabled: form.get("enabled") === "on",
            access: String(form.get("access") ?? "both"),
            action: String(form.get("action") ?? "throttle"),
            throttleKbps: rawThrottle ? Number(rawThrottle) : null,
          },
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setState({ kind: "error", message: payload.error ?? "The fair-use policy could not be saved." });
        return;
      }
      setState({ kind: "saved" });
      router.refresh();
    } catch {
      setState({ kind: "error", message: "The platform could not be reached. Check the server and try again." });
    }
  }

  return (
    <form onSubmit={onSubmit}>
      {!configured && (
        <p className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
          Existing packages are still using their saved fair-use rules. Saving this policy makes the ISP-wide rules authoritative for every package.
        </p>
      )}
      <label className="flex items-center gap-2 text-[13px] text-zinc-300">
        <input type="checkbox" name="enabled" defaultChecked={enabled} className="h-3.5 w-3.5 accent-emerald-600" />
        Enforce fair use across this ISP
      </label>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Select
          label="Apply to access methods"
          name="access"
          defaultValue={access}
          options={[
            { value: "both", label: "PPPoE and HotSpot" },
            { value: "pppoe", label: "PPPoE only" },
            { value: "hotspot", label: "HotSpot only" },
            { value: "none", label: "Neither" },
          ]}
        />
        <Select
          label="When an allowance is exceeded"
          name="action"
          defaultValue={action}
          options={[
            { value: "throttle", label: "Reduce speed" },
            { value: "monitor_only", label: "Monitor only" },
          ]}
        />
        <Input
          label="Reduced speed ceiling (kbps)"
          name="throttleKbps"
          type="number"
          defaultValue={throttleKbps ?? ""}
          placeholder="Automatic — 25% of package speed"
          hint="Optional ISP-wide ceiling. Each subscriber is still capped at their purchased speed. Leave blank for the standard 25% policy."
        />
      </div>
      {state.kind === "error" && (
        <p role="alert" className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">{state.message}</p>
      )}
      {state.kind === "saved" && (
        <p className="mt-3 rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">Saved. The ISP policy now governs fair-use enforcement across packages.</p>
      )}
      <div className="mt-4">
        <Button type="submit" disabled={state.kind === "saving"}>
          {state.kind === "saving" ? "Saving…" : "Save ISP fair-use policy"}
        </Button>
      </div>
    </form>
  );
}
