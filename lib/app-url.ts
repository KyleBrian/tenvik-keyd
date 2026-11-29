/**
 * The application's own URL.
 *
 * WHY THIS IS NOT A `??` DEFAULT
 *
 * The URL used to be read as `process.env.APP_URL ?? "http://localhost:3000"`
 * in six places. Five of those six built the **M-Pesa payment callback**
 * URL — the address Safaricom's Daraja calls when a subscriber's phone
 * approves a payment.
 *
 * A missing `APP_URL` therefore did not fail. It failed *later*, at the
 * payment, and it failed silently: the customer was charged, the STK
 * push was accepted, the callback went to `http://localhost:3000` on a
 * server that is not listening there, and the payment sat in "pending"
 * for ever. The money moved and the platform never knew.
 *
 * That is the worst shape a default can have. It is not loud, it is not
 * wrong in a way anybody notices, and it only shows up in production,
 * where APP_URL is the one variable that differs from a laptop.
 *
 * So there is one function, and it has one rule: **outside production a
 * development default is fine; in production a missing URL is an error
 * that is raised immediately, where somebody can read it.**
 *
 * THE DEFAULT IS STILL THERE, ON PURPOSE
 *
 * A developer running `next dev` has no `APP_URL` and should not have to
 * set one to look at a page. So the fallback stays — but only where it
 * cannot hide a production fault.
 *
 * WHAT ELSE READS THIS
 *
 * `app/api/diagnostic/route.ts` already lists `APP_URL` as a required
 * variable. It was reporting the truth while five other files quietly
 * assumed the opposite. That inconsistency is what this module removes:
 * the diagnostic endpoint and the code now agree on what "required"
 * means.
 */

/**
 * Is this a production runtime?
 *
 * Next.js sets `NODE_ENV=production` for `next build` and `next start`,
 * and `development` for `next dev`. The check is on the variable rather
 * than on the build output because the same code runs under both.
 */
function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

/**
 * The configured URL, with no fallback and no validation.
 *
 * `null` when it is unset or blank.
 */
function configured(): string | null {
  const raw = process.env.APP_URL;
  if (typeof raw !== "string") return null;

  const trimmed = raw.trim();
  if (trimmed === "") return null;

  return trimmed.replace(/\/+$/, "");
}

/**
 * The application's own base URL, without a trailing slash.
 *
 * Throws when `APP_URL` is missing or unusable and the runtime is
 * production. Outside production it falls back to the development
 * address, so `next dev` works with no environment set up at all.
 */
export function appUrl(): string {
  const value = configured();

  if (value) {
    assertUsable(value);
    return value;
  }

  if (isProduction()) {
    throw new Error(
      "APP_URL is not set. It is the address Safaricom calls when a " +
        "subscriber approves an M-Pesa payment, so a missing value means " +
        "payments are charged and never settled. Set it to the public " +
        "address of this deployment — for example https://billing.example.co.ke.",
    );
  }

  return "http://localhost:3000";
}

/**
 * The application's base URL, or `null` when it is not configured.
 *
 * For the places that must not throw: a health page, a diagnostic page,
 * a check that reports rather than acts. Those want to say "this is not
 * configured", not to take the request down.
 */
export function appUrlOrNull(): string | null {
  const value = configured();
  if (!value) return null;

  try {
    assertUsable(value);
    return value;
  } catch {
    return null;
  }
}

/**
 * A URL a browser or a payment gateway can actually call.
 *
 * A relative value, or one without a host, is not a callback address.
 * It would be sent to Safaricom and come back as a request to nothing.
 */
function assertUsable(value: string): void {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new Error(
      `APP_URL ("${value}") is not a URL. It must be the full public address ` +
        "of this deployment, including the scheme — for example " +
        "https://billing.example.co.ke.",
    );
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(
      `APP_URL ("${value}") must use http or https. A payment gateway ` +
        "cannot follow any other scheme.",
    );
  }

  if (!url.hostname) {
    throw new Error(`APP_URL ("${value}") has no host.`);
  }
}

/**
 * The full URL of a path on this application.
 *
 * `appUrl("/api/payments/stk/callback")` rather than a template string
 * with the base pasted in, because a pasted-in base is how the
 * `localhost` default reached the payment callbacks in the first place.
 */
export function appUrlFor(path: string): string {
  const suffix = path.startsWith("/") ? path : `/${path}`;
  return `${appUrl()}${suffix}`;
}
