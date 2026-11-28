"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/**
 * The hotspot portal.
 *
 * This is the screen a customer sees on their phone, standing in a hotel
 * lobby with a voucher code, or sitting in a café with no data bundle. It
 * has one job: get them online, and get them back online when they fall
 * off.
 *
 * So it is one column, it is short, the buttons are large, and the words
 * on it are the words a customer would use. "Enter your code", not "redeem
 * a prepaid access credential".
 *
 * THREE WAYS IN
 *
 *   - a code they bought at the counter
 *   - a package they pay for with M-Pesa, right now
 *   - the phone number they paid with, when they have nothing else
 *
 * THE HAND-BACK
 *
 * The portal is not the router. When the router sent the customer here, it
 * left the address it wanted them to reach in the URL, and the portal hands
 * them back to the router's own login with the credentials filled in. The
 * customer ends up with a real session on the access point, with the right
 * speed limit, and the platform's books match what the router is doing.
 *
 * When there is no router to hand back to — the customer opened the portal
 * from a browser instead of from the wifi network — the credentials are
 * shown instead, with instructions.
 */

export interface PortalPackage {
  id: string;
  name: string;
  description: string | null;
  priceMinor: string;
  downloadKbps: number;
  uploadKbps: number;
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
  planName: string;
  expiresAt: string;
  /** The router's own login endpoint, when the customer arrived from one. */
  routerLoginUrl: string | null;
  /** Where the router wanted them to go. */
  destination: string | null;
}

type Step = "choose" | "code" | "buy" | "paying" | "restore" | "connected";

export function HotspotPortal({
  tenant,
  branding,
  packages,
  grant,
}: {
  tenant: string;
  branding: PortalBranding;
  packages: PortalPackage[];
  grant: PortalGrant | null;
}) {
  const [step, setStep] = useState<Step>(grant ? "connected" : "choose");
  const [code, setCode] = useState("");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<PortalPackage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [access, setAccess] = useState<PortalGrant | null>(grant);
  const pollRef = useRef<number | null>(null);

  const accent = branding.accent || "#2E9E82";

  const money = useCallback((minor: string) => {
    const value = Number(minor) / 100;
    return `KES ${value.toLocaleString("en-KE", { maximumFractionDigits: 0 })}`;
  }, []);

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
    } & Record<string, unknown>;
    if (!response.ok) {
      throw new Error(payload.error ?? "that did not work. try again.");
    }
    return payload;
  }

  function land(payload: Record<string, unknown>) {
    const next: PortalGrant = {
      username: String(payload.username ?? ""),
      password: String(payload.password ?? ""),
      planName: String(payload.planName ?? ""),
      expiresAt: String(payload.expiresAt ?? ""),
      routerLoginUrl: grant?.routerLoginUrl ?? null,
      destination: grant?.destination ?? null,
    };
    setAccess(next);
    setStep("connected");
    setError(null);
    setNotice(null);
  }

  async function redeem() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload = await post("/redeem", { code, phone, fullName: name });
      land(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "that did not work.");
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload = await post("/restore", { phone });
      land(payload);
      setNotice("You are back on your package.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "we could not find that payment.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function buy() {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    setStep("paying");
    try {
      const payload = await post("/pay", {
        planId: chosen.id,
        phone,
        fullName: name,
      });
      const intentId = String(payload.intentId ?? "");
      await poll(intentId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "the payment could not start.");
      setStep("buy");
    } finally {
      setBusy(false);
    }
  }

  /**
   * Wait for the money.
   *
   * The customer is looking at their phone, approving a prompt. The portal
   * asks the platform every couple of seconds whether the payment landed,
   * and gives up after a minute and a half — long enough for a queue at the
   * counter, short enough that the page does not spin forever.
   */
  async function poll(intentId: string) {
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      const response = await fetch(
        `/api/hotspot/${tenant}/status?intent=${encodeURIComponent(intentId)}`,
        { cache: "no-store" },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: string;
        error?: string;
      } & Record<string, unknown>;

      if (payload.ok) {
        land(payload);
        return;
      }
      if (payload.status === "failed") {
        setError("the payment did not go through. try again.");
        setStep("buy");
        return;
      }
      await new Promise((resolve) => {
        pollRef.current = window.setTimeout(resolve, 2000);
      });
    }
    setError("the payment is taking longer than usual. check your phone.");
    setStep("buy");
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
      timeZone: "UTC",
    });
  }, [access]);

  return (
    <div
      className="min-h-screen"
      style={{ background: "#F4F2EC", color: "#14181B" }}
    >
      <header
        className="border-b"
        style={{ borderColor: "#E3DED2", background: "#FBFAF7" }}
      >
        <div className="mx-auto flex max-w-md items-center gap-3 px-5 py-4">
          {branding.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={branding.logoUrl}
              alt=""
              className="h-9 w-9 rounded-panel object-cover"
            />
          ) : (
            <span
              className="flex h-9 w-9 items-center justify-center rounded-panel text-sm font-bold text-white"
              style={{ background: accent }}
            >
              {branding.portalTitle.slice(0, 1).toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold leading-tight">
              {branding.portalTitle}
            </p>
            <p className="truncate text-[12px] leading-tight text-[#6C7580]">
              {branding.tagline}
            </p>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-md px-5 pb-16 pt-6">
        {error && (
          <div
            className="mb-4 rounded-panel px-4 py-3 text-[14px]"
            style={{ background: "#FBE9E6", color: "#8C2F26" }}
          >
            {error}
          </div>
        )}
        {notice && (
          <div
            className="mb-4 rounded-panel px-4 py-3 text-[14px]"
            style={{ background: "#E4F2EC", color: "#1D6B54" }}
          >
            {notice}
          </div>
        )}

        {/* ---- Choose what to do ---- */}
        {step === "choose" && (
          <div className="space-y-3">
            <Choice
              accent={accent}
              title="I have a code"
              detail="You bought a voucher at the counter"
              onClick={() => setStep("code")}
            />
            {branding.showPackages && packages.length > 0 && (
              <Choice
                accent={accent}
                title="Buy internet"
                detail="Pay with M-Pesa, right now"
                onClick={() => setStep("buy")}
              />
            )}
            <Choice
              accent={accent}
              title="I paid before"
              detail="Get back on with your phone number"
              onClick={() => setStep("restore")}
              muted
            />
          </div>
        )}

        {/* ---- Redeem a code ---- */}
        {step === "code" && (
          <Panel
            title="Enter your code"
            detail="The code is on the voucher you bought."
            onBack={() => setStep("choose")}
          >
            <Field
              label="Voucher code"
              value={code}
              onChange={setCode}
              placeholder="ABCD-2345"
              autoCapitalize="characters"
            />
            <Field
              label="Phone number"
              value={phone}
              onChange={setPhone}
              placeholder="07XX XXX XXX"
              inputMode="tel"
            />
            <Field
              label="Your name (optional)"
              value={name}
              onChange={setName}
              placeholder="Grace Wanjiru"
            />
            <Button
              accent={accent}
              busy={busy}
              onClick={redeem}
              disabled={!code || phone.length < 6}
            >
              Connect me
            </Button>
          </Panel>
        )}

        {/* ---- Buy a packet ---- */}
        {step === "buy" && (
          <Panel
            title="Choose a package"
            detail="Pay with M-Pesa. You will get a prompt on your phone."
            onBack={() => setStep("choose")}
          >
            <ul className="space-y-3">
              {packages.map((pack) => (
                <li key={pack.id}>
                  <button
                    type="button"
                    onClick={() => setChosen(pack)}
                    className={`w-full rounded-panel border p-4 text-left transition-colors ${
                      chosen?.id === pack.id
                        ? "border-transparent"
                        : "border-[#E3DED2] bg-white"
                    }`}
                    style={
                      chosen?.id === pack.id
                        ? { background: accent, color: "#fff" }
                        : undefined
                    }
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-[16px] font-semibold">
                        {pack.name}
                      </span>
                      <span className="font-mono text-[16px] font-semibold">
                        {money(pack.priceMinor)}
                      </span>
                    </div>
                    <div
                      className="mt-1 text-[13px]"
                      style={{
                        color: chosen?.id === pack.id ? "#EAF6F1" : "#6C7580",
                      }}
                    >
                      {pack.description ??
                        `${Math.round(pack.downloadKbps / 1000)} Mbps · 24 hours`}
                    </div>
                  </button>
                </li>
              ))}
            </ul>

            {chosen && (
              <div className="mt-4 space-y-3">
                <Field
                  label="Phone number"
                  value={phone}
                  onChange={setPhone}
                  placeholder="07XX XXX XXX"
                  inputMode="tel"
                />
                <Button accent={accent} busy={busy} onClick={buy}>
                  Pay {money(chosen.priceMinor)} with M-Pesa
                </Button>
              </div>
            )}
          </Panel>
        )}

        {/* ---- Waiting for the payment ---- */}
        {step === "paying" && (
          <div className="rounded-panel border border-[#E3DED2] bg-white p-6 text-center">
            <span
              className="mx-auto mb-4 block h-10 w-10 animate-spin rounded-full border-4 border-[#E3DED2]"
              style={{ borderTopColor: accent }}
            />
            <p className="text-[17px] font-semibold">Check your phone</p>
            <p className="mt-1.5 text-[14px] leading-relaxed text-[#6C7580]">
              Approve the M-Pesa prompt. You will be connected the moment the
              payment lands.
            </p>
          </div>
        )}

        {/* ---- Get back on ---- */}
        {step === "restore" && (
          <Panel
            title="Get back online"
            detail="Enter the phone number you paid with. We will find your payment and reconnect you."
            onBack={() => setStep("choose")}
          >
            <Field
              label="Phone number"
              value={phone}
              onChange={setPhone}
              placeholder="07XX XXX XXX"
              inputMode="tel"
            />
            <Button
              accent={accent}
              busy={busy}
              onClick={restore}
              disabled={phone.length < 6}
            >
              Reconnect me
            </Button>
          </Panel>
        )}

        {/* ---- Online ---- */}
        {step === "connected" && access && (
          <Connected
            accent={accent}
            access={access}
            expiry={expiry}
            supportPhone={branding.supportPhone}
            supportEmail={branding.supportEmail}
            onRestart={() => {
              setAccess(null);
              setStep("choose");
              setCode("");
              setPhone("");
            }}
          />
        )}

        {branding.supportPhone && (
          <p className="mt-8 text-center text-[13px] text-[#6C7580]">
            Need help?{" "}
            <a
              href={`tel:${branding.supportPhone}`}
              className="font-medium underline"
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

function Choice({
  title,
  detail,
  onClick,
  accent,
  muted,
}: {
  title: string;
  detail: string;
  onClick: () => void;
  accent: string;
  muted?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center justify-between rounded-panel border border-[#E3DED2] bg-white p-5 text-left transition-transform active:scale-[0.99]"
    >
      <span>
        <span
          className="block text-[17px] font-semibold"
          style={{ color: muted ? "#14181B" : accent }}
        >
          {title}
        </span>
        <span className="mt-0.5 block text-[13.5px] text-[#6C7580]">
          {detail}
        </span>
      </span>
      <span className="text-[20px] text-[#A9B1B9]">→</span>
    </button>
  );
}

function Panel({
  title,
  detail,
  onBack,
  children,
}: {
  title: string;
  detail: string;
  onBack: () => void;
  children: React.ReactNode;
}) {
  return (
    <div>
      <button
        type="button"
        onClick={onBack}
        className="mb-4 text-[14px] font-medium text-[#6C7580]"
      >
        ← Back
      </button>
      <h1 className="text-[22px] font-semibold leading-tight">{title}</h1>
      <p className="mt-1.5 text-[14.5px] leading-relaxed text-[#6C7580]">
        {detail}
      </p>
      <div className="mt-5 space-y-4">{children}</div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  inputMode,
  autoCapitalize,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  inputMode?: "tel" | "text" | "numeric";
  autoCapitalize?: "characters" | "none";
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-[#6C7580]">
        {label}
      </span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        inputMode={inputMode}
        autoCapitalize={autoCapitalize}
        autoComplete="off"
        className="w-full rounded-panel border border-[#E3DED2] bg-white px-4 py-3.5 text-[16px] focus-visible:outline-[2px_solid_#5A6470] focus-visible:outline-offset-2 focus:border-[#A9B1B9]"
      />
    </label>
  );
}

function Button({
  children,
  onClick,
  busy,
  disabled,
  accent,
}: {
  children: React.ReactNode;
  onClick: () => void;
  busy?: boolean;
  disabled?: boolean;
  accent: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      className="w-full rounded-panel px-5 py-4 text-[16px] font-semibold text-white transition-opacity disabled:opacity-40"
      style={{ background: accent }}
    >
      {busy ? "Working…" : children}
    </button>
  );
}

/**
 * The screen after they are in.
 *
 * The hand-back is the important part: the browser is sent to the router's
 * own login with the credentials in it, so the customer gets a session on
 * the access point without typing anything.
 */
function Connected({
  access,
  expiry,
  accent,
  supportPhone,
  supportEmail,
  onRestart,
}: {
  access: PortalGrant;
  expiry: string | null;
  accent: string;
  supportPhone: string | null;
  supportEmail: string | null;
  onRestart: () => void;
}) {
  const [handedOff, setHandedOff] = useState(false);

  return (
    <div>
      <div
        className="rounded-panel p-6 text-center"
        style={{ background: "#E4F2EC" }}
      >
        <span
          className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full text-[22px] text-white"
          style={{ background: accent }}
        >
          ✓
        </span>
        <p className="text-[19px] font-semibold" style={{ color: "#1D6B54" }}>
          You are online
        </p>
        {access.planName && (
          <p className="mt-1 text-[14px] text-[#2F6E5C]">{access.planName}</p>
        )}
        {expiry && (
          <p className="mt-0.5 text-[13px] text-[#4E8272]">
            Access until {expiry}
          </p>
        )}
      </div>

      {access.routerLoginUrl ? (
        <form
          action={access.routerLoginUrl}
          method="post"
          className="mt-5"
          onSubmit={() => setHandedOff(true)}
        >
          <input type="hidden" name="username" value={access.username} />
          <input type="hidden" name="password" value={access.password} />
          <input type="hidden" name="dst" value={access.destination ?? ""} />
          <input type="hidden" name="popup" value="false" />
          <button
            type="submit"
            className="w-full rounded-panel px-5 py-4 text-[16px] font-semibold text-white"
            style={{ background: accent }}
          >
            {handedOff ? "Connecting you…" : "Connect me to the wifi"}
          </button>
          <p className="mt-2.5 text-center text-[13px] leading-relaxed text-[#6C7580]">
            This signs you in to the access point. It happens once, and you
            will not see it again.
          </p>
        </form>
      ) : (
        <div className="mt-5 rounded-panel border border-[#E3DED2] bg-white p-5">
          <p className="text-[14px] font-semibold">Your wifi login</p>
          <p className="mt-1 text-[13px] leading-relaxed text-[#6C7580]">
            Open the wifi network on your phone and enter these.
          </p>
          <dl className="mt-3 space-y-2.5">
            <div>
              <dt className="text-[12px] font-medium uppercase tracking-wide text-[#8B949E]">
                Username
              </dt>
              <dd className="mt-0.5 font-mono text-[15px] select-all">
                {access.username}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] font-medium uppercase tracking-wide text-[#8B949E]">
                Password
              </dt>
              <dd className="mt-0.5 font-mono text-[15px] select-all">
                {access.password}
              </dd>
            </div>
          </dl>
        </div>
      )}

      <div className="mt-5 rounded-panel border border-[#E3DED2] bg-white p-5">
        <p className="text-[14px] font-semibold">If you get dropped</p>
        <p className="mt-1 text-[13.5px] leading-relaxed text-[#6C7580]">
          Come back to this page and choose &ldquo;I paid before&rdquo;. Your
          phone number is all you need.
        </p>
      </div>

      <button
        type="button"
        onClick={onRestart}
        className="mt-5 w-full rounded-panel border border-[#E3DED2] bg-white px-5 py-3.5 text-[15px] font-medium"
      >
        Start again
      </button>

      {(supportPhone || supportEmail) && (
        <p className="mt-6 text-center text-[13px] text-[#6C7580]">
          {supportPhone ? (
            <a href={`tel:${supportPhone}`} className="underline">
              {supportPhone}
            </a>
          ) : null}
          {supportPhone && supportEmail ? " · " : null}
          {supportEmail ? (
            <a href={`mailto:${supportEmail}`} className="underline">
              {supportEmail}
            </a>
          ) : null}
        </p>
      )}
    </div>
  );
}
