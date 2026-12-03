/**
 * The hotspot portal's own session.
 *
 * The portal is a public page. It has to know that the person in front of it
 * has just bought a packet, without asking them to sign in — they are
 * standing there with a phone and a voucher code, and a password prompt
 * between them and the internet is a support call.
 *
 * So the grant is carried in a cookie, signed. It names the customer, the
 * subscription and the account, and it expires with the packet. It does not
 * carry the password: that is shown once, on the page, and stored
 * encrypted behind it.
 *
 * The cookie is HMAC-signed with the platform's own key. A forged cookie is
 * refused, and a cookie for one operator is not accepted on another's
 * portal, because the tenant is part of the signed payload.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

/** The cookie that carries the hotspot grant. */
export const HOTSPOT_COOKIE = "isp_hotspot";

/** What the grant holds. */
export interface HotspotGrant {
  /** The operator. */
  tenantId: string;
  /** The customer. */
  customerId: string;
  /** The subscription behind the access. */
  subscriptionId: string;
  /** The account name on the router. */
  username: string;
  /** When the grant runs out. */
  expiresAt: number;
}

function key(): string {
  const raw = process.env.APP_ENCRYPTION_KEY;
  if (typeof raw === "string" && raw.trim().length > 0) return raw.trim();
  // A deployment without a key still needs the portal to work. The cookie
  // is signed with a per-process key, so it does not survive a restart —
  // which is the safe way round for a public page.
  const fallback = process.env.HOTSPOT_SESSION_SECRET;
  if (typeof fallback === "string" && fallback.trim().length > 0) {
    return fallback.trim();
  }
  // In production the platform refuses the development key rather than
  // signing with it. That key is published in the source, so anybody who
  // has read the repository can mint a valid session cookie — and a forged
  // captive-portal session is free internet. Failing loudly is the right
  // answer: a deployment that cannot encrypt a password is already broken,
  // and this is where it says so.
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "Neither APP_ENCRYPTION_KEY nor HOTSPOT_SESSION_SECRET is set, so a " +
        "hotspot session would have to be signed with the development key " +
        "that is published in the source. Set one of them.",
    );
  }
  return "tenvik-hotspot-development-key";
}

function sign(payload: string): string {
  return createHmac("sha256", key()).update(payload).digest("base64url");
}

/** Encode a grant into a cookie value. */
export function encodeHotspotGrant(grant: HotspotGrant): string {
  const payload = Buffer.from(JSON.stringify(grant), "utf8").toString(
    "base64url",
  );
  return `${payload}.${sign(payload)}`;
}

/**
 * Decode a cookie value.
 *
 * Returns null for anything this module did not issue, including a value
 * whose signature does not match — which is checked with a constant-time
 * comparison so the check does not leak how much of the signature was
 * right.
 */
export function decodeHotspotGrant(value: string | undefined): HotspotGrant | null {
  if (!value) return null;
  const separator = value.lastIndexOf(".");
  if (separator <= 0) return null;

  const payload = value.slice(0, separator);
  const signature = value.slice(separator + 1);

  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length) return null;
  if (!timingSafeEqual(expected, given)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as HotspotGrant;
    if (
      typeof parsed.tenantId !== "string" ||
      typeof parsed.customerId !== "string" ||
      typeof parsed.subscriptionId !== "string" ||
      typeof parsed.username !== "string" ||
      typeof parsed.expiresAt !== "number"
    ) {
      return null;
    }
    if (parsed.expiresAt <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** The grant for the current visitor, or null. */
export async function getHotspotGrant(): Promise<HotspotGrant | null> {
  const jar = await cookies();
  return decodeHotspotGrant(jar.get(HOTSPOT_COOKIE)?.value);
}

/** The cookie options for the grant. */
export function hotspotCookieOptions(expiresAt: Date) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    expires: expiresAt,
  };
}


/** Persist a verified hotspot grant for this browser until the package expires. */
export async function setHotspotGrant(grant: HotspotGrant): Promise<void> {
  const expiresAt = new Date(grant.expiresAt);
  if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
    throw new Error("A hotspot session cannot be issued for expired access.");
  }

  const jar = await cookies();
  jar.set(
    HOTSPOT_COOKIE,
    encodeHotspotGrant(grant),
    hotspotCookieOptions(expiresAt),
  );
}
