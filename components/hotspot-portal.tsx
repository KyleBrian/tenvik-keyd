"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatPortalRate } from "@/lib/hotspot/presentation";

/**
 * The hotspot portal.
 *
 * ONE FIELD.
 *
 * The customer has a voucher code from the counter. They should not need to
 * understand the platform's provisioning terminology: one field, one
 * button, and the platform does the work behind it.
 *
 * THE DEAD END IS A SHELF
 *
 * A number with nothing on it is not an error and a grey box. It is the
 * moment the customer is told what the packages cost, so the platform
 * says so and shows the shelf. The answer to "I have no package" is a
 * package, and the page that says "no package" without showing one has
 * failed the customer.
 *
 * THE MATERIAL
 *
 * The same near-black ground and hairline structure as the rest of the
 * product, with the operator's own accent carrying the action. A
 * customer on a phone in a hotel lobby is looking at this in bright
 * daylight, so the type is large and the target is a finger's size.
 */

export interface PortalPackage {
  id: string;
  name: string;
  description: string | null;
  priceMinor: string;
  downloadKbps: number;
  uploadKbps: number;
  dataCapBytes: string;
  validityDays: number;
  sessionTimeoutSeconds: number;
  onlineTimeLimitSeconds: number;
  maxDevices: number;
  hotspotDataLimitBytes: string;
}

export interface PortalBranding {
  portalTitle: string;
  tagline: string;
  logoUrl: string | null;
  accent: string;
  supportPhone: string | null;
  supportEmail: string | null;
  showPackages: boolean;
}

export interface PortalGrant {
  username: string;
  password: string;
  /** RouterOS HTTP-CHAP response for the current router challenge. */
  chapResponse: string | null;
  planName: string;
  expiresAt: string;
  /** The router's own login endpoint, when the customer arrived from one. */
  routerLoginUrl: string | null;
  /** Where the router wanted them to go. */
  destination: string | null;
}

type Step = "connect" | "buy" | "paying" | "payment_pending" | "provisioning" | "connected";

export function HotspotPortal({
  tenant,
  branding,
  packages,
  grant,
  routerId,
  routerLoginUrl,
  destination,
  chapId,
  chapChallenge,
  canBuyOnline,
}: {
  tenant: string;
  branding: PortalBranding;
  packages: PortalPackage[];
  grant: PortalGrant | null;
  routerId: string | null;
  routerLoginUrl: string | null;
  destination: string | null;
  chapId: string | null;
  chapChallenge: string | null;
  canBuyOnline: boolean;
}) {
  const [step, setStep] = useState<Step>(grant ? "connected" : "connect");
  const [input, setInput] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [chosen, setChosen] = useState<PortalPackage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [access, setAccess] = useState<PortalGrant | null>(grant);
  const [pendingSubscriptionId, setPendingSubscriptionId] = useState<string | null>(null);
  const [pendingIntentId, setPendingIntentId] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);

  const accent = branding.accent || "#2E9E82";
  const pendingPaymentStorageKey = `tenvik:hotspot:${tenant}:pending-payment`;

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(pendingPaymentStorageKey);
      if (saved === "unknown") {
        setError(
          "A previous payment request could not be confirmed. Check your M-Pesa messages or contact your provider before trying again.",
        );
        setStep("payment_pending");
      } else if (saved && /^[0-9a-f-]{36}$/i.test(saved)) {
        setPendingIntentId(saved);
        setError(
          "A previous M-Pesa request is still being checked. Do not start another payment until its status is clear.",
        );
        setStep("payment_pending");
      }
    } catch {
      // Storage may be unavailable in a restricted captive-portal browser.
    }
  }, [pendingPaymentStorageKey]);

  useEffect(() => {
    return () => {
      if (pollRef.current) window.clearTimeout(pollRef.current);
    };
  }, []);

  async function post(path: string, body: Record<string, unknown>) {
    const response = await fetch(`/api/hotspot/${tenant}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
      reason?: string;
    } & Record<string, unknown>;
    if (!response.ok) {
      throw Object.assign(
        new Error(payload.error ?? "That did not work. Try again."),
        { reason: payload.reason, status: response.status },
      );
    }
    return payload;
  }

  function land(payload: Record<string, unknown>) {
    const next: PortalGrant = {
      username: String(payload.username ?? ""),
      password: String(payload.password ?? ""),
      chapResponse:
        typeof payload.chapResponse === "string" ? payload.chapResponse : null,
      planName: String(payload.planName ?? ""),
      expiresAt: String(payload.expiresAt ?? ""),
      routerLoginUrl,
      destination,
    };
    setAccess(next);
    setStep("connected");
    setError(null);
    setNotice(null);
  }

  /**
   * The one button.
   *
   * A voucher code activates an existing prepaid package. If the customer
   * has no code, the package shelf is the next step rather than a dead end.
   */
  async function connect() {
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      const payload = await post("/connect", {
        input,
        fullName: name,
        routerId,
        chapId,
        chapChallenge,
      });
      if (payload.status === "provisioning" && payload.subscriptionId) {
        const subscriptionId = String(payload.subscriptionId);
        setPendingSubscriptionId(subscriptionId);
        setStep("provisioning");
        setNotice(
          typeof payload.message === "string"
            ? payload.message
            : "Your voucher was accepted. We are finishing the network setup.",
        );
        await pollSubscription(subscriptionId);
        return;
      }
      land(payload);
      setNotice("Your package is active. Finish connecting below.");
    } catch (err) {
      const reason =
        err instanceof Error && "reason" in err
          ? String((err as { reason?: string }).reason ?? "")
          : "";

      if (reason === "no_package") {
        setError(
          err instanceof Error
            ? err.message
            : "We do not have a package on that number yet.",
        );
        setPhone(input);
        setStep("buy");
        return;
      }
      if (reason === "verification_required") {
        setError(
          "We cannot restore an existing account from a phone number alone. Contact your provider to verify ownership, or choose a new package below.",
        );
        setPhone(input);
        setStep("buy");
        return;
      }

      setError(err instanceof Error ? err.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  }

  async function buy() {
    if (!canBuyOnline || !chosen) return;
    setBusy(true);
    setError(null);
    setStep("paying");
    try {
      const payload = await post("/pay", {
        planId: chosen.id,
        phone,
        fullName: name,
        routerId,
      });
      const intentId = String(payload.intentId ?? "");
      if (!intentId) throw new Error("The payment request could not be tracked.");
      setPendingIntentId(intentId);
      try {
        window.sessionStorage.setItem(pendingPaymentStorageKey, intentId);
      } catch {
        // Keep the in-memory guard even when session storage is unavailable.
      }
      await poll(intentId);
    } catch (err) {
      const details =
        typeof err === "object" && err !== null
          ? (err as { status?: unknown; reason?: unknown })
          : {};
      const status = typeof details.status === "number" ? details.status : null;
      const ambiguous =
        status === null ||
        (status >= 500 && details.reason !== "payment_configuration");

      if (ambiguous) {
        // The browser may have lost the response after the server sent the
        // STK request. Without an intent id, block another attempt in this
        // tab rather than risk charging the customer twice.
        setPendingIntentId(null);
        try {
          window.sessionStorage.setItem(pendingPaymentStorageKey, "unknown");
        } catch {
          // The warning remains visible for this page session.
        }
        setError(
          "We could not confirm whether the payment request reached M-Pesa. Check your messages and contact your provider before trying again.",
        );
        setStep("payment_pending");
      } else {
        setError(err instanceof Error ? err.message : "The payment could not start.");
        setStep("buy");
      }
    } finally {
      setBusy(false);
    }
  }

  /**
   * A voucher is already redeemed at this point. Retry only the network
   * write; never ask the customer to redeem the same code a second time.
   * The background provisioner gets time to apply the access; this endpoint
   * checks its recorded result and only retries on an explicit customer action.
   */
  async function pollSubscription(subscriptionId: string, retry = false) {
    const deadline = Date.now() + 90_000;
    let shouldRetry = retry;
    while (Date.now() < deadline) {
      const query = new URLSearchParams({ subscription: subscriptionId });
      if (routerId) query.set("routerId", routerId);
      if (chapId) query.set("chap-id", chapId);
      if (chapChallenge) query.set("chap-challenge", chapChallenge);
      if (shouldRetry) query.set("retry", "1");
      shouldRetry = false;
      const response = await fetch(
        `/api/hotspot/${tenant}/status?${query.toString()}`,
        { cache: "no-store" },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: string;
        message?: string;
      } & Record<string, unknown>;

      if (payload.ok) {
        land(payload);
        setNotice("Your voucher is active. Finish connecting below.");
        return;
      }
      if (payload.status === "expired" || payload.status === "suspended") {
        setError(
          typeof payload.message === "string"
            ? payload.message
            : "Your voucher is saved, but the service needs attention.",
        );
        return;
      }
      await new Promise((resolve) => {
        pollRef.current = window.setTimeout(resolve, 2000);
      });
    }

    setError(
      "Your voucher was accepted, but the router has not confirmed access yet. Check again in a moment.",
    );
  }

  /**
   * Wait for the money.
   *
   * The customer is looking at their phone, approving a prompt. The portal
   * asks the platform every couple of seconds whether the payment landed,
   * and gives up after a minute and a half — long enough for a queue at
   * the counter, short enough that the page does not spin forever.
   */
  async function poll(intentId: string) {
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      let payload: {
        ok?: boolean;
        status?: string;
        error?: string;
      } & Record<string, unknown>;

      try {
        const query = new URLSearchParams({ intent: intentId });
        if (chapId) query.set("chap-id", chapId);
        if (chapChallenge) query.set("chap-challenge", chapChallenge);
        const response = await fetch(
          `/api/hotspot/${tenant}/status?${query.toString()}`,
          { cache: "no-store" },
        );
        payload = (await response.json().catch(() => ({}))) as typeof payload;
      } catch {
        // A temporary connection failure must not send the customer back to
        // the purchase form while an STK request may still be active.
        await new Promise((resolve) => {
          pollRef.current = window.setTimeout(resolve, 2000);
        });
        continue;
      }

      if (payload.ok) {
        land(payload);
        setPendingIntentId(null);
        try {
          window.sessionStorage.removeItem(pendingPaymentStorageKey);
        } catch {
          // The grant is already active; storage cleanup is best-effort.
        }
        return;
      }
      if (payload.status === "failed") {
        setError("The payment was rejected. You can try again.");
        setPendingIntentId(null);
        try {
          window.sessionStorage.removeItem(pendingPaymentStorageKey);
        } catch {
          // The definitive failure is already recorded by the server.
        }
        setStep("buy");
        return;
      }
      if (payload.status === "suspended") {
        setError(
          "Your payment was received, but this service is paused. Do not pay again; please contact your provider.",
        );
        setStep("payment_pending");
        return;
      }
      await new Promise((resolve) => {
        pollRef.current = window.setTimeout(resolve, 2000);
      });
    }

    setPendingIntentId(intentId);
    setError(
      "We still cannot confirm this payment. Check your M-Pesa messages and do not start another payment until the status is clear.",
    );
    setStep("payment_pending");
  }

  const expiry = useMemo(() => {
    if (!access?.expiresAt) return null;
    const date = new Date(access.expiresAt);
    if (Number.isNaN(date.getTime())) return null;
    return date.toLocaleString("en-KE", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      // The timezone is explicit because this is rendered on the server as
      // well as in the browser. Left to the machine, the server writes the
      // expiry in the server's timezone and the browser rewrites it in the
      // reader's — and the two disagree, and React rebuilds the tree.
      timeZone: "Africa/Nairobi",
    });
  }, [access]);

  const shelf = branding.showPackages ? packages : [];

  return (
    <div className="site-grain min-h-screen bg-site-ground text-site-ink">
      <PortalHeader branding={branding} accent={accent} />

      <HotspotHero
        title={branding.portalTitle}
        tagline={branding.tagline}
        accent={accent}
      />

      <main className="mx-auto max-w-lg px-gutter pb-16 pt-10 sm:pt-14">
        {error && (
          <div
            className="mb-6 rounded-xl border px-4 py-3 text-[14px]"
            style={{
              borderColor: `${accent}55`,
              background: `${accent}14`,
              color: "#F3F6FA",
            }}
          >
            {error}
          </div>
        )}
        {notice && (
          <div
            className="mb-6 rounded-xl border px-4 py-3 text-[14px]"
            style={{
              borderColor: `${accent}55`,
              background: `${accent}14`,
              color: "#F3F6FA",
            }}
          >
            {notice}
          </div>
        )}

        {/* ---- The one field ---- */}
        {step === "connect" && (
          <div>
            <p className="site-label" style={{ color: accent }}>
              WiFi
            </p>
            <h1 className="display mt-3 text-[32px] leading-[1.1] sm:text-[40px]">
              Get online.
            </h1>

            <label className="mt-8 block">
              <span className="mb-2 block text-[13px] text-site-faint">
                Voucher code
              </span>
              <input
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="ABCD-2345"
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                className="w-full rounded-xl border border-site-rule bg-site-panel px-4 py-4 text-[16px] text-site-ink placeholder:text-site-faint focus-ring focus:border-site-accent"
              />
            </label>

            <label className="mt-3 block">
              <span className="mb-2 block text-[13px] text-site-faint">
                Your name (optional)
              </span>
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Grace Wanjiru"
                autoComplete="name"
                className="w-full rounded-xl border border-site-rule bg-site-panel px-4 py-3 text-[15px] text-site-ink placeholder:text-site-faint focus-ring focus:border-site-accent"
              />
            </label>

            <button
              type="button"
              onClick={connect}
              disabled={busy || input.trim().length < 4}
              className="mt-5 w-full rounded-xl px-5 py-4 text-[16px] font-semibold text-white transition-opacity disabled:opacity-40 [@media(pointer:coarse)]:min-h-[44px]"
              style={{ background: accent }}
            >
              {busy ? "Working…" : "Connect me"}
            </button>

            {shelf.length > 0 && (
              <p className="mt-6 text-center text-[13px] text-site-faint">
                No code?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setStep("buy");
                    setError(null);
                  }}
                  className="underline underline-offset-4"
                  style={{ color: accent }}
                >
                  {canBuyOnline ? "Buy a package" : "View packages"}
                </button>
              </p>
            )}
          </div>
        )}

        {/* ---- The shelf ---- */}
        {step === "buy" && (
          <div>
            <p className="site-label" style={{ color: accent }}>
              Packages
            </p>
            <h1 className="display mt-3 text-[30px] leading-[1.1] sm:text-[36px]">
              Pick one.
            </h1>

            {shelf.length === 0 ? (
              <p className="mt-8 rounded-xl border border-site-rule bg-site-panel px-4 py-5 text-[14px] text-site-muted">
                There are no packages on sale right now. Please ask at the
                counter.
              </p>
            ) : (
              <ul className="mt-7 space-y-3">
                {shelf.map((pack) => (
                  <li key={pack.id}>
                    <button
                      type="button"
                      onClick={() => setChosen(pack)}
                      className={`w-full rounded-xl border p-4 text-left transition-colors ${
                        chosen?.id === pack.id
                          ? "border-transparent"
                          : "border-site-rule bg-site-panel hover:border-site-accent/50"
                      }`}
                      style={
                        chosen?.id === pack.id
                          ? { background: accent, color: "#fff" }
                          : undefined
                      }
                    >
                      <PortalPackageCardContent
                        pack={pack}
                        selected={chosen?.id === pack.id}
                        accent={accent}
                      />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {chosen && canBuyOnline && (
              <div className="mt-6 space-y-3">
                <label className="block">
                  <span className="mb-2 block text-[13px] text-site-faint">
                    Phone number
                  </span>
                  <input
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="07XX XXX XXX"
                    inputMode="tel"
                    autoComplete="tel"
                    className="w-full rounded-xl border border-site-rule bg-site-panel px-4 py-4 text-[16px] text-site-ink placeholder:text-site-faint focus-ring focus:border-site-accent"
                  />
                </label>
                <button
                  type="button"
                  onClick={buy}
                  disabled={busy || phone.trim().length < 9}
                  className="w-full rounded-xl px-5 py-4 text-[16px] font-semibold text-white transition-opacity disabled:opacity-40"
                  style={{ background: accent }}
                >
                  {busy ? "Working…" : `Pay ${formatPortalMoney(chosen.priceMinor)} with M-Pesa`}
                </button>
              </div>
            )}
            {chosen && !canBuyOnline && (
              <p className="mt-6 rounded-xl border border-site-rule bg-site-panel px-4 py-4 text-[13px] leading-relaxed text-site-muted">
                Online payments are not enabled yet. Ask your provider for a voucher for this package.
              </p>
            )}

            <button
              type="button"
              onClick={() => {
                setStep("connect");
                setError(null);
              }}
              className="mt-6 text-[14px] text-site-muted underline-offset-4 hover:underline"
            >
              ← I have a code
            </button>
          </div>
        )}

        {/* ---- Voucher accepted; waiting for the router ---- */}
        {step === "provisioning" && (
          <div className="rounded-xl border border-site-rule bg-site-panel p-8 text-center">
            {busy && (
              <span
                className="mx-auto mb-5 block h-10 w-10 animate-spin rounded-full border-4 border-site-rule"
                style={{ borderTopColor: accent }}
              />
            )}
            <p className="display text-[22px]">Finishing your connection</p>
            <p className="mt-3 text-[14.5px] leading-relaxed text-site-muted">
              Your voucher is safely recorded. We are checking that the router has applied your access.
            </p>
            {pendingSubscriptionId && (
              <button
                type="button"
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    await pollSubscription(pendingSubscriptionId, true);
                  } catch {
                    setError("The network could not be checked. Try again when the connection is available.");
                  } finally {
                    setBusy(false);
                  }
                }}
                disabled={busy}
                className="mt-6 w-full rounded-xl px-5 py-4 text-[15px] font-semibold text-white disabled:opacity-40"
                style={{ background: accent }}
              >
                {busy ? "Checking…" : "Check connection again"}
              </button>
            )}
          </div>
        )}

        {/* ---- Waiting for the payment ---- */}
        {step === "paying" && (
          <div className="rounded-xl border border-site-rule bg-site-panel p-8 text-center">
            <span
              className="mx-auto mb-5 block h-10 w-10 animate-spin rounded-full border-4 border-site-rule"
              style={{ borderTopColor: accent }}
            />
            <p className="display text-[22px]">Check your phone</p>
            <p className="mt-3 text-[14.5px] leading-relaxed text-site-muted">
              Approve the M-Pesa prompt. You will be connected the moment the
              payment lands.
            </p>
          </div>
        )}

        {step === "payment_pending" && (
          <div className="rounded-xl border border-site-rule bg-site-panel p-8 text-center">
            <p className="display text-[22px]">Payment status pending</p>
            <p className="mt-3 text-[14.5px] leading-relaxed text-site-muted">
              Do not pay again yet. Check your M-Pesa messages or contact your
              provider so the same request can be reconciled.
            </p>
            {pendingIntentId && (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  setStep("paying");
                  try {
                    await poll(pendingIntentId);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="mt-6 w-full rounded-xl px-5 py-3 text-[14px] font-semibold text-white disabled:opacity-40"
                style={{ background: accent }}
              >
                {busy ? "Checking…" : "Check payment status"}
              </button>
            )}
          </div>
        )}

        {/* ---- Online ---- */}
        {step === "connected" && access && (
          <Connected
            tenant={tenant}
            accent={accent}
            access={access}
            expiry={expiry}
            supportPhone={branding.supportPhone}
            supportEmail={branding.supportEmail}
            onRestart={() => {
              setAccess(null);
              setStep("connect");
              setInput("");
              setPhone("");
              setPendingIntentId(null);
              try {
                window.sessionStorage.removeItem(pendingPaymentStorageKey);
              } catch {
                // The customer explicitly restarted the portal flow.
              }
            }}
          />
        )}

        {branding.supportPhone && step !== "connected" && (
          <p className="mt-10 text-center text-[13px] text-site-faint">
            Need help?{" "}
            <a
              href={`tel:${branding.supportPhone}`}
              className="underline underline-offset-4"
              style={{ color: accent }}
            >
              {branding.supportPhone}
            </a>
          </p>
        )}
      </main>
    </div>
  );
}

/**
 * The screen after they are in.
 *
 * The hand-back is the important part: the browser POSTs the credentials to
 * the registered router's own login endpoint, so the customer gets a
 * session on the access point without typing anything.
 */
export function HotspotPortalPreview({
  branding,
  packages,
  canBuyOnline,
}: {
  branding: PortalBranding;
  packages: PortalPackage[];
  canBuyOnline: boolean;
}) {
  const [view, setView] = useState<"connect" | "packages">("connect");
  const accent = branding.accent || "#2E9E82";
  const shelf = branding.showPackages ? packages : [];

  return (
    <div className="w-full">
      <div className="mb-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setView("connect")}
          className={`rounded-lg border px-3 py-2 text-xs font-medium ${
            view === "connect"
              ? "border-site-accent bg-site-accent/10 text-site-ink"
              : "border-site-rule text-site-muted"
          }`}
        >
          Connect screen
        </button>
        <button
          type="button"
          onClick={() => setView("packages")}
          className={`rounded-lg border px-3 py-2 text-xs font-medium ${
            view === "packages"
              ? "border-site-accent bg-site-accent/10 text-site-ink"
              : "border-site-rule text-site-muted"
          }`}
        >
          Package shelf
        </button>
      </div>

      <div className="site-grain overflow-hidden rounded-2xl border border-site-hair bg-site-ground text-site-ink">
        <PortalHeader branding={branding} accent={accent} />
        <div className="relative h-32 overflow-hidden border-y border-white/10">
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{ backgroundImage: "url('/hotspot-hero.jpg')" }}
            aria-hidden="true"
          />
          <div
            className="absolute inset-0"
            style={{
              background: `linear-gradient(90deg, rgba(8,12,20,0.95) 0%, rgba(8,12,20,0.55) 70%, rgba(8,12,20,0.2) 100%), radial-gradient(circle at 90% 20%, ${accent}33 0, transparent 60%)`,
            }}
            aria-hidden="true"
          />
          <div className="relative flex h-full flex-col justify-center px-5">
            <p className="text-[9px] font-semibold uppercase tracking-[0.22em]" style={{ color: accent }}>
              WELCOME
            </p>
            <p className="display mt-2 max-w-[16ch] text-[21px] leading-tight text-white">
              Your connection starts here.
            </p>
            <p className="mt-1 max-w-[28ch] text-[11px] text-white/60">
              {branding.tagline || "Simple, reliable Wi-Fi."}
            </p>
          </div>
        </div>
        <div className="mx-auto max-w-lg px-5 pb-7 pt-7">
          {view === "connect" ? (
            <div>
              <p className="site-label" style={{ color: accent }}>WiFi</p>
              <h3 className="display mt-2 text-[26px] leading-tight">Get online.</h3>
              <p className="mt-3 text-[13px] leading-relaxed text-site-muted">
                Enter the voucher code from your provider, or choose a package below.
              </p>
              <div className="mt-5 rounded-xl border border-site-rule bg-site-panel px-4 py-3 text-[13px] text-site-faint">
                Enter voucher code
              </div>
              <div
                className="mt-3 rounded-xl px-4 py-3 text-center text-[13px] font-semibold text-white"
                style={{ background: accent }}
              >
                Connect
              </div>
              {shelf.length > 0 && (
                <p className="mt-4 text-center text-[12px] text-site-faint">
                  No code? <span style={{ color: accent }}>{canBuyOnline ? "Buy a package" : "View packages"}</span>
                </p>
              )}
            </div>
          ) : (
            <div>
              <p className="site-label" style={{ color: accent }}>Packages</p>
              <h3 className="display mt-2 text-[26px] leading-tight">Pick one.</h3>
              <p className="mt-3 text-[13px] leading-relaxed text-site-muted">
                {canBuyOnline ? "Choose a package and pay securely to get online." : "Choose a package and ask your provider for a voucher."}
              </p>
              {shelf.length === 0 ? (
                <p className="mt-5 rounded-xl border border-site-rule bg-site-panel px-4 py-4 text-[13px] text-site-muted">
                  {branding.showPackages
                    ? "There are no packages on sale right now."
                    : "Package offers are hidden on this portal."}
                </p>
              ) : (
                <ul className="mt-5 space-y-2">
                  {shelf.map((pack) => (
                    <li
                      key={pack.id}
                      className="rounded-xl border border-site-rule bg-site-panel p-3"
                    >
                      <PortalPackageCardContent
                        pack={pack}
                        selected={false}
                        accent={accent}
                      />
                    </li>
                  ))}
                </ul>
              )}
              {!canBuyOnline && shelf.length > 0 && (
                <p className="mt-3 rounded-xl border border-site-rule bg-site-panel px-3 py-3 text-[11px] text-site-muted">
                  Online payments are not enabled. Customers use vouchers from the provider.
                </p>
              )}
            </div>
          )}
          {(branding.supportPhone || branding.supportEmail) && (
            <p className="mt-5 text-center text-[11px] text-site-faint">
              Support {branding.supportPhone ?? branding.supportEmail}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The welcome band.
 *
 * A photograph, not a diagram: the customer arrived from a captive portal
 * on a phone and has about two seconds of patience. The image is fixed and
 * the operator's shape and colour sit on top of it, so every provider gets
 * the same quality of first screen without having to supply artwork.
 */
function HotspotHero({
  title,
  tagline,
  accent,
}: {
  title: string;
  tagline: string;
  accent: string;
}) {
  return (
    <section className="relative isolate overflow-hidden border-y border-white/10">
      <div
        className="absolute inset-0 -z-10 bg-cover bg-center"
        style={{ backgroundImage: "url('/hotspot-hero.jpg')" }}
        aria-hidden="true"
      />
      <div
        className="absolute inset-0 -z-10"
        style={{
          background: `linear-gradient(90deg, rgba(8,12,20,0.95) 0%, rgba(8,12,20,0.76) 45%, rgba(8,12,20,0.28) 100%), radial-gradient(circle at 86% 28%, ${accent}44 0, transparent 52%)`,
        }}
        aria-hidden="true"
      />
      <div className="relative mx-auto max-w-6xl px-gutter py-12 sm:py-16">
        <p
          className="text-[10px] font-semibold uppercase tracking-[0.28em]"
          style={{ color: accent }}
        >
          WELCOME TO {title}
        </p>
        <h2 className="display mt-3 max-w-[15ch] text-[28px] leading-[1.06] text-white sm:text-[40px]">
          Your connection starts here.
        </h2>
        <p className="mt-3 max-w-[38ch] text-[13.5px] leading-relaxed text-white/70 sm:text-[15px]">
          {tagline || "Simple, reliable Wi-Fi. Get online in a few moments."}
        </p>
      </div>
    </section>
  );
}

function PortalHeader({
  branding,
  accent,
}: {
  branding: PortalBranding;
  accent: string;
}) {
  return (
    <header className="border-b border-site-hair">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-gutter py-4">
        {branding.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={branding.logoUrl}
            alt=""
            className="h-10 w-10 rounded-xl object-cover"
          />
        ) : (
          <span
            className="flex h-10 w-10 items-center justify-center rounded-xl text-base font-bold text-white"
            style={{ background: accent }}
          >
            {branding.portalTitle.slice(0, 1).toUpperCase()}
          </span>
        )}
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold leading-tight">
            {branding.portalTitle}
          </p>
          <p className="truncate text-[12px] leading-tight text-site-faint">
            {branding.tagline || "Connect to the internet."}
          </p>
        </div>
      </div>
    </header>
  );
}

function PortalPackageCardContent({
  pack,
  selected,
  accent,
}: {
  pack: PortalPackage;
  selected: boolean;
  accent: string;
}) {
  const muted = selected ? "rgba(255,255,255,0.72)" : "#8A93A0";
  const gigabytes = Number(pack.dataCapBytes) > 0
    ? (Number(pack.dataCapBytes) / 1024 ** 3).toFixed(1)
    : null;

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[15.5px] font-semibold leading-tight">
              {pack.name}
            </span>
            {selected && (
              <span
                className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white"
              >
                Selected
              </span>
            )}
          </div>
          {pack.description && (
            <p className="mt-1 line-clamp-2 text-[12px] leading-snug" style={{ color: muted }}>
              {pack.description}
            </p>
          )}
        </div>
        <div className="shrink-0 text-right">
          <div className="font-mono text-[17px] font-semibold leading-none">
            {formatPortalMoney(pack.priceMinor)}
          </div>
          <div className="mt-1 text-[10px] uppercase tracking-[0.12em]" style={{ color: muted }}>
            {pack.validityDays} {pack.validityDays === 1 ? "day" : "days"}
          </div>
        </div>
      </div>

      {/* The four things a customer compares, as figures rather than
          sentences: speed down, speed up, data, devices. */}
      <div className="mt-3 grid grid-cols-2 gap-1.5 text-[11.5px]">
        <span
          className="rounded-lg px-2.5 py-1.5"
          style={{
            background: selected ? "rgba(255,255,255,0.16)" : `${accent}14`,
            color: selected ? "#fff" : "#C9D1DA",
          }}
        >
          ↓ {formatPortalRate(pack.downloadKbps)}
        </span>
        <span
          className="rounded-lg px-2.5 py-1.5"
          style={{
            background: selected ? "rgba(255,255,255,0.16)" : `${accent}14`,
            color: selected ? "#fff" : "#C9D1DA",
          }}
        >
          ↑ {formatPortalRate(pack.uploadKbps)}
        </span>
        <span
          className="rounded-lg px-2.5 py-1.5"
          style={{
            background: selected ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.05)",
            color: selected ? "#fff" : "#C9D1DA",
          }}
        >
          {gigabytes ? `${gigabytes} GB` : "Unlimited"}
        </span>
        <span
          className="rounded-lg px-2.5 py-1.5"
          style={{
            background: selected ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.05)",
            color: selected ? "#fff" : "#C9D1DA",
          }}
        >
          {pack.maxDevices} {pack.maxDevices === 1 ? "device" : "devices"}
        </span>
      </div>
    </>
  );
}

function formatPortalMoney(minor: string): string {
  const value = Number(minor) / 100;
  return `KES ${value.toLocaleString("en-KE", { maximumFractionDigits: 0 })}`;
}

interface HotspotUsage {
  usageBytes: string | null;
  dataCapBytes: string;
  hotspotDataLimitBytes: string;
  fairUseEnabled: boolean;
  fairUseAction: string;
  usageUpdatedAt: string | null;
  usageEstimated: boolean;
  currentPeriodEnd: string;
  status: string;
}

function Connected({
  tenant,
  access,
  expiry,
  accent,
  supportPhone,
  supportEmail,
  onRestart,
}: {
  tenant: string;
  access: PortalGrant;
  expiry: string | null;
  accent: string;
  supportPhone: string | null;
  supportEmail: string | null;
  onRestart: () => void;
}) {
  const signIn = access.routerLoginUrl && access.chapResponse
    ? access.routerLoginUrl
    : null;
  const [usage, setUsage] = useState<HotspotUsage | null>(null);
  const [usageLoading, setUsageLoading] = useState(true);
  const [usageError, setUsageError] = useState<string | null>(null);

  const loadUsage = useCallback(async () => {
    setUsageLoading(true);
    setUsageError(null);
    try {
      const response = await fetch(`/api/hotspot/${tenant}/usage`, {
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => ({}))) as HotspotUsage & {
        error?: string;
      };
      if (!response.ok) {
        throw new Error(payload.error ?? "Usage could not be loaded.");
      }
      setUsage(payload);
    } catch (error) {
      setUsageError(
        error instanceof Error ? error.message : "Usage could not be loaded.",
      );
    } finally {
      setUsageLoading(false);
    }
  }, [tenant]);

  useEffect(() => {
    void loadUsage();
  }, [loadUsage]);

  const usedBytes = usage?.usageBytes ? BigInt(usage.usageBytes) : 0n;
  const fairUseCapBytes = usage ? BigInt(usage.dataCapBytes) : 0n;
  const hardQuotaBytes = usage ? BigInt(usage.hotspotDataLimitBytes) : 0n;
  const percentage = (cap: bigint) =>
    usage && usage.usageBytes !== null && cap > 0n
      ? usedBytes >= cap
        ? 100
        : Number((usedBytes * 10000n) / cap) / 100
      : null;
  const fairUsePercent = percentage(fairUseCapBytes);
  const hardQuotaPercent = percentage(hardQuotaBytes);

  return (
    <div>
      <p className="site-label" style={{ color: accent }}>
        Access ready
      </p>
      <h1 className="display mt-3 text-[30px] leading-[1.1] sm:text-[36px]">
        Your package is active.
      </h1>
      <p className="mt-3 text-[15px] text-site-muted">
        {access.planName}
        {expiry ? ` · until ${expiry}` : ""}
      </p>
      <p className="mt-2 text-[13px] leading-relaxed text-site-faint">
        Finish the router sign-in below to join the WiFi network.
      </p>

      <section className="mt-6 rounded-xl border border-site-rule bg-site-panel p-4" aria-label="Package usage">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[12px] font-medium uppercase tracking-wide text-site-faint">
              Data usage
            </p>
            <p className="mt-1 text-[14px] text-site-ink">
              {usageLoading && !usage
                ? "Checking usage…"
                : usage?.usageBytes === null
                  ? "Usage not measured yet"
                  : usage
                    ? formatPortalBytes(usage.usageBytes ?? "0")
                    : "Usage unavailable"}

            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadUsage()}
            disabled={usageLoading}
            className="rounded-lg border border-site-rule px-3 py-2 text-[12px] text-site-muted disabled:opacity-50"
          >
            {usageLoading ? "Refreshing…" : "Refresh"}
          </button>
        </div>

        {usage && fairUseCapBytes > 0n && (
          <div className="mt-4">
            <div className="flex items-center justify-between gap-3 text-[12px]">
              <span className="text-site-faint">Fair-use allowance</span>
              <span className="text-site-ink">
                {usage.usageBytes === null ? "Usage not measured" : `${formatPortalBytes(usage.usageBytes)} / ${formatPortalBytes(usage.dataCapBytes)}`}
              </span>
            </div>
            {fairUsePercent !== null && (
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-site-rule" role="progressbar" aria-label="Fair-use allowance" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fairUsePercent)}>
                <div className="h-full rounded-full" style={{ width: `${fairUsePercent}%`, background: accent }} />
              </div>
            )}
          </div>
        )}

        {usage && hardQuotaBytes > 0n && (
          <div className="mt-4">
            <div className="flex items-center justify-between gap-3 text-[12px]">
              <span className="text-site-faint">Hard HotSpot data limit</span>
              <span className="text-site-ink">
                {usage.usageBytes === null ? "Usage not measured" : `${formatPortalBytes(usage.usageBytes)} / ${formatPortalBytes(usage.hotspotDataLimitBytes)}`}
              </span>
            </div>
            {hardQuotaPercent !== null && (
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-site-rule" role="progressbar" aria-label="Hard HotSpot data limit" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(hardQuotaPercent)}>
                <div className="h-full rounded-full" style={{ width: `${hardQuotaPercent}%`, background: accent }} />
              </div>
            )}
            <p className="mt-2 text-[11px] text-site-faint">Access is stopped when this hard quota is reached.</p>
          </div>
        )}

        {usage && usage.usageBytes === null && (fairUseCapBytes > 0n || hardQuotaBytes > 0n) && (
          <p className="mt-2 text-[12px] text-site-faint">
            Configured limits are shown above. Usage will appear after the next successful network sample.
          </p>
        )}
        {usageError && (
          <p className="mt-2 text-[12px] text-site-faint">
            {usageError}
          </p>
        )}
        {usage && (
          <div className="mt-3 space-y-1 text-[11px] text-site-faint">
            <p>
              {fairUseCapBytes === 0n
                ? "No fair-use allowance is configured."
                : usage.fairUseEnabled && usage.fairUseAction === "throttle"
                  ? "Fair-use speed reduction applies when its allowance is reached."
                  : usage.fairUseEnabled
                    ? "Fair use is monitored without automatic speed reduction."
                    : "A fair-use allowance is configured, but fair-use enforcement is disabled."}
            </p>
            {usage.usageUpdatedAt && (
              <p>
                Last usage update: {new Date(usage.usageUpdatedAt).toLocaleString()}
                {usage.usageEstimated ? " · estimated" : ""}
              </p>
            )}
          </div>
        )}
      </section>

      {signIn ? (
        <form
          method="post"
          action={signIn}
          className="mt-8"
          autoComplete="off"
        >
          <input type="hidden" name="username" value={access.username} />
          <input type="hidden" name="password" value={access.chapResponse ?? access.password} />
          {access.destination && (
            <input type="hidden" name="dst" value={access.destination} />
          )}
          <button
            type="submit"
            className="w-full rounded-xl px-5 py-4 text-center text-[16px] font-semibold text-white"
            style={{ background: accent }}
          >
            Finish connecting
          </button>
        </form>
      ) : (
        <div className="mt-8 rounded-xl border border-site-rule bg-site-panel p-5">
          <p className="text-[14px] leading-relaxed text-site-muted">
            {access.routerLoginUrl
              ? "The router did not provide a usable CHAP challenge. Open the router login page again to request a fresh challenge, then return here:"
              : "Use these credentials on the router login page if your phone does not connect automatically:"}
          </p>
          <dl className="mt-4 space-y-3">
            <Row label="Username" value={access.username} />
            <Row label="Password" value={access.password} />
          </dl>
          {access.routerLoginUrl && (
            <a
              href={access.routerLoginUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-4 inline-flex text-[13px] underline underline-offset-4"
              style={{ color: accent }}
            >
              Refresh router login challenge
            </a>
          )}
          <p className="mt-4 text-[13px] text-site-faint">
            Keep this page open until the phone says it is connected.
          </p>
        </div>
      )}

      <button
        type="button"
        onClick={onRestart}
        className="mt-6 text-[14px] text-site-muted underline-offset-4 hover:underline"
      >
        Use a different code or number
      </button>

      {(supportPhone || supportEmail) && (
        <p className="mt-10 text-center text-[13px] text-site-faint">
          Need help?{" "}
          {supportPhone && (
            <a
              href={`tel:${supportPhone}`}
              className="underline underline-offset-4"
              style={{ color: accent }}
            >
              {supportPhone}
            </a>
          )}
          {supportPhone && supportEmail ? " · " : ""}
          {supportEmail && (
            <a
              href={`mailto:${supportEmail}`}
              className="underline underline-offset-4"
              style={{ color: accent }}
            >
              {supportEmail}
            </a>
          )}
        </p>
      )}
    </div>
  );
}

function formatPortalBytes(value: string): string {
  const bytes = BigInt(value);
  const units = [
    { label: "TB", factor: 1024n ** 4n },
    { label: "GB", factor: 1024n ** 3n },
    { label: "MB", factor: 1024n ** 2n },
    { label: "KB", factor: 1024n },
  ];
  for (const unit of units) {
    if (bytes >= unit.factor) {
      const amount = Number((bytes * 100n) / unit.factor) / 100;
      return `${amount.toLocaleString("en-KE", { maximumFractionDigits: 2 })} ${unit.label}`;
    }
  }
  return `${bytes.toString()} B`;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-[13px] text-site-faint">{label}</dt>
      <dd className="break-all font-mono text-[15px] text-site-ink">{value}</dd>
    </div>
  );
}
